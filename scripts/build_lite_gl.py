"""Writes the lite model's weights for src/litegl.js (WebGL): 16-bit floats, in the order the shaders read them.
Usage: python scripts/build_lite_gl.py   (needs numpy and onnx)"""
import numpy as np, onnx
from onnx import numpy_helper as nh
W = {i.name.removesuffix('_h'): nh.to_array(i).astype(np.float32) for i in onnx.load('public/models/lite-fp32.onnx').graph.initializer}
def conv(name):
    w, b = W[f'{name}.weight'], W[f'{name}.bias']          # out, in, y, x
    o, i = w.shape[0] // 4, w.shape[1] // 4
    m = w.reshape(o, 4, i, 4, 9).transpose(0, 4, 2, 3, 1)   # out/4, tap, in/4, column (in), row (out)
    return np.concatenate([np.concatenate([m[k].ravel(), b[4 * k:4 * k + 4]]) for k in range(o)])
names = ['stem'] + [f'blocks.{i}.conv{j}' for i in range(7) for j in (1, 2)] + ['head']
up = W['up'].reshape(3, 4, 3, 9).transpose(1, 3, 2, 0)      # sub-pixel, tap, column (in), row (out)
read = W['read'].transpose(0, 2, 3, 1)                      # out, y, x, in
out = np.concatenate([read.ravel(), up.ravel()] + [conv(n) for n in names]).astype(np.float16)
out.tofile('public/models/lite-gl.bin'); print(out.size, 'weights')
