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
