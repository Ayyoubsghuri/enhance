"""Builds the two bundled ONNX models from the official Real-ESRGAN weights.

    pip install torch onnx numpy
    python scripts/build_models.py <dir with the .pth files> public/models

The network (SRVGGNetCompact) is written out by hand: 3x3 convs + PReLU, pixel
shuffle x4, plus a nearest-neighbour skip. Weights are stored as float16 to keep
the download small. `*-fp16` computes in float16 (WebGPU with shader-f16);
`*-fp32` casts the same weights up to float32 (any other GPU, and the CPU).
"""
import sys
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto as T, helper as h, numpy_helper as nh


def build(sd, half):
    nodes, inits = [], []

    def weight(name, arr):
        inits.append(nh.from_array(arr.astype(np.float16), name))
        if half:
            return name
        nodes.append(h.make_node("Cast", [name], [name + "_f"], to=T.FLOAT))
        return name + "_f"

    x = "input"
    if half:
        nodes.append(h.make_node("Cast", ["input"], ["x16"], to=T.FLOAT16))
        x = "x16"
    src = x
    idx = sorted({int(k.split(".")[1]) for k in sd})
    for i in idx:
        w = sd[f"body.{i}.weight"].numpy()
        out = f"t{i}"
        if w.ndim == 4:
            names = [weight(f"w{i}", w), weight(f"b{i}", sd[f"body.{i}.bias"].numpy())]
            nodes.append(h.make_node("Conv", [x, *names], [out], kernel_shape=[3, 3], pads=[1] * 4))
        else:
            nodes.append(h.make_node("PRelu", [x, weight(f"s{i}", w.reshape(-1, 1, 1))], [out]))
        x = out
    nodes.append(h.make_node("DepthToSpace", [x], ["ps"], blocksize=4, mode="CRD"))
    inits.append(nh.from_array(np.array([1, 1, 4, 4], np.float32), "scales"))
    nodes.append(h.make_node("Resize", [src, "", "scales"], ["near"], mode="nearest",
                             coordinate_transformation_mode="asymmetric", nearest_mode="floor"))
    nodes.append(h.make_node("Add", ["ps", "near"], ["sum" if half else "output"]))
    if half:
        nodes.append(h.make_node("Cast", ["sum"], ["output"], to=T.FLOAT))
    g = h.make_graph(nodes, "srvgg",
                     [h.make_tensor_value_info("input", T.FLOAT, [1, 3, "h", "w"])],
                     [h.make_tensor_value_info("output", T.FLOAT, [1, 3, "h4", "w4"])], inits)
    m = h.make_model(g, opset_imports=[h.make_opsetid("", 17)], ir_version=8)
    onnx.checker.check_model(m)
    return m


src, dst = Path(sys.argv[1]), Path(sys.argv[2])
for pth, name in (("realesr-general-x4v3", "general"), ("realesr-general-wdn-x4v3", "denoise")):
    sd = torch.load(src / f"{pth}.pth", map_location="cpu", weights_only=True)["params"]
    for half in (True, False):
        onnx.save(build(sd, half), dst / f"{name}-{'fp16' if half else 'fp32'}.onnx")
