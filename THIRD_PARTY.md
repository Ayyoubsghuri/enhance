# Third-party notices

The app is inspired by [NextGenUp](https://github.com/riponcm/nextgenUp) (MIT). None of its code is included.
Libraries: ONNX Runtime Web (MIT), Mediabunny (MPL-2.0), DM Sans (OFL-1.1).
Sample photos: `chelsea` and `coffee` from scikit-image, and the raccoon from SciPy (public domain or CC0).

## Game Look model

`public/models/game-*.onnx` is a small network trained for this app. It learned from picture pairs
made with [LCM Dreamshaper v7](https://huggingface.co/SimianLuo/LCM_Dreamshaper_v7) (MIT) and
[ControlNet 1.1 soft edge](https://huggingface.co/lllyasviel/control_v11p_sd15_softedge) (CreativeML OpenRAIL-M),
starting from COCO val2017 photos (each under its own Flickr licence). VGG16 weights were used only as a training loss.
None of those models or photos are included.

## NERVE

`public/models/nerve-*.onnx` is the 2x OTF GAN model of [NERVE](https://huggingface.co/Phips/NERVE) by Philip Hofmann,
Apache License 2.0 (full text in `licenses/NERVE-LICENSE.txt`). Changes: converted to float16 weights, the bicubic
enlargement is written as a convolution, and a second, box-reduced output was added.

`public/models/lite-*.onnx` is a smaller network trained for this app to reproduce NERVE's output on
COCO photos (each under its own Flickr licence). VGG16 weights were used only as a training loss.

## Real-ESRGAN

`public/models/denoise-*.onnx` are converted from the official Real-ESRGAN weights.

```
BSD 3-Clause License

Copyright (c) 2021, Xintao Wang
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
