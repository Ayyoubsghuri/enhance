"""Builds the two 2x networks: `nerve` (Best) and `lite` (Fast, video).

    pip install torch onnx onnxruntime safetensors numpy
    python scripts/build_2x_models.py <nerve|lite> <weights file> public/models

nerve: Phips/NERVE models/2x_NERVE_OTF_gan.safetensors
lite:  a small network trained for this app to copy nerve (state dict, .pt)

Outputs: `output` (2x size) and `same` (2x size averaged back to 1x). Weights are
stored as float16; `*-fp32` casts them up at load time.
"""
import sys

import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn.functional as F
from onnx import TensorProto as T, helper as h, numpy_helper as nh
from torch import nn


def enlarge_kernel(mode, r):
    """The 2x enlargement written as one convolution, which every GPU supports."""
    n = 2 * r + 1
    k = torch.zeros(4, 1, n, n)
    for y in range(n):
        for x in range(n):
            im = torch.zeros(1, 1, 3 * n, 3 * n)
            im[0, 0, n + y, n + x] = 1
            up = F.interpolate(im, scale_factor=2, mode=mode, align_corners=False)
            c = 2 * (n + r)
            k[:, 0, y, x] = up[0, 0, c:c + 2, c:c + 2].reshape(4)
    w = torch.zeros(12, 3, n, n)
    for ch in range(3):
        w[ch * 4:ch * 4 + 4, ch] = k[:, 0]
    return w


class Block(nn.Module):
    def __init__(s, c, bias):
        super().__init__()
        s.conv1, s.conv2 = nn.Conv2d(c, c, 3, 1, 1, bias=bias), nn.Conv2d(c, c, 3, 1, 1, bias=bias)

    def forward(s, x):
        return x + s.conv2(F.relu(s.conv1(x)))


class Net(nn.Module):
    def __init__(s, c, n, stem, bias, mode, block=1):
        super().__init__()
        s.block = block  # side of the pixel blocks the network reads
        s.stem = nn.Conv2d(3 * block**2, c, stem, 1, stem // 2, bias=bias)
        s.blocks = nn.Sequential(*[Block(c, bias) for _ in range(n)])
        s.head = nn.Conv2d(c, 12 * block**2, 3, 1, 1, bias=bias)
        s.r = 2 if mode == "bicubic" else 1
        s.register_buffer("up", enlarge_kernel(mode, s.r))
        s.register_buffer("read", torch.eye(12).reshape(12, 3, 2, 2))

    def forward(s, x):
        # Block reading as a strided convolution: same result, no reshaping.
        f = s.stem(F.conv2d(x, s.read, stride=2) if s.block == 2 else x)
        base = F.pixel_shuffle(F.conv2d(F.pad(x, (s.r,) * 4, mode="replicate"), s.up), 2)
        y = (F.pixel_shuffle(s.head(f + s.blocks(f)), 2 * s.block) + base).clamp(0, 1)
        return y, F.avg_pool2d(y, 2)


def load(kind, path):
    if kind == "nerve":
        from safetensors.torch import load_file
        net = Net(64, 24, 5, False, "bicubic")
        sd = {k.replace("upsampler.0", "head"): v for k, v in load_file(path).items()}
    else:
        net = Net(48, 7, 3, True, "bilinear", 2)
        name = lambda k: (k.replace("i.", "stem.", 1) if k[0] == "i" else k.replace("o.", "head.", 1) if k[0] == "o"
                          else f"blocks.{k.split('.')[1]}.conv{'1' if k[0] == 'a' else '2'}.{k.split('.')[2]}")
        sd = {name(k): v for k, v in torch.load(path, map_location="cpu", weights_only=True).items()}
    missing, extra = net.load_state_dict(sd, strict=False)
    assert sorted(missing) == ["read", "up"] and not extra, (missing, extra)
    return net.eval()


def convert(m, half):
    g, first = m.graph, []
    for i in list(g.initializer):
        if i.data_type != T.FLOAT:
            continue
        g.initializer.remove(i)
        g.initializer.append(nh.from_array(nh.to_array(i).astype(np.float16), i.name if half else i.name + "_h"))
        if not half:
            first.append(h.make_node("Cast", [i.name + "_h"], [i.name], to=T.FLOAT))
    last = []
    if half:
        for n in g.node:
            if n.op_type == "Constant" and n.attribute[0].t.data_type == T.FLOAT:
                n.attribute[0].t.CopyFrom(nh.from_array(nh.to_array(n.attribute[0].t).astype(np.float16)))
            n.input[:] = ["x16" if v == "input" else v + "16" if v in ("output", "same") else v for v in n.input]
            n.output[:] = [v + "16" if v in ("output", "same") else v for v in n.output]
        first = [h.make_node("Cast", ["input"], ["x16"], to=T.FLOAT16)]
        last = [h.make_node("Cast", [v + "16"], [v], to=T.FLOAT) for v in ("output", "same")]
    nodes = first + list(g.node) + last
    del g.node[:], g.value_info[:]
    g.node.extend(nodes)
    onnx.checker.check_model(m, full_check=True)
    return m


kind, path, dst = sys.argv[1:4]
net = load(kind, path)
axes = {"input": {2: "h", 3: "w"}, "output": {2: "h2", 3: "w2"}, "same": {2: "h", 3: "w"}}
torch.onnx.export(net, torch.rand(1, 3, 64, 80), "/tmp/_2x.onnx", input_names=["input"], output_names=["output", "same"],
                  dynamic_axes=axes, opset_version=17, dynamo=False)
print(sorted({n.op_type for n in onnx.load("/tmp/_2x.onnx").graph.node}))
x = torch.rand(1, 3, 96, 128)
with torch.no_grad():
    want = [v.numpy() for v in net(x)]
for half in (True, False):
    out = f"{dst}/{kind}-{'fp16' if half else 'fp32'}.onnx"
    onnx.save(convert(onnx.load("/tmp/_2x.onnx"), half), out)
    got = ort.InferenceSession(out, providers=["CPUExecutionProvider"]).run(None, {"input": x.numpy()})
    print(out, "max difference", max(float(abs(a - b).max()) for a, b in zip(got, want)))
