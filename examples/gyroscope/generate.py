# Copyright 2026 Arm Limited
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
# generated with AI

"""Regenerate the synthetic 12-second SDS gyroscope recording."""
from math import cos, pi, sin
from pathlib import Path
from struct import pack

rate = 256
samples_per_block = 32
with Path(__file__).with_name("Gyroscope.0.sds").open("wb") as recording:
    for first in range(0, 12 * rate, samples_per_block):
        block = bytearray()
        for index in range(first, first + samples_per_block):
            t = index / rate
            x = 60 * cos(2 * pi * t / 3) + 18 * sin(2 * pi * 16 * t)
            y = 60 * sin(2 * pi * t / 3)
            z = 45 * sin(2 * pi * t / 5) + 12 * sin(2 * pi * 32 * t)
            block.extend(pack("<fff", x, y, z))
        recording.write(pack("<II", first, len(block)))
        recording.write(block)
