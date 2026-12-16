"""Draws the icon exported games get (a play button on a green tile) as PNGs and a Windows .ico.

Pure Python, so it runs anywhere: python3 tools/player/make_icon.py <out folder>
"""
import struct
import sys
import zlib


def png(size: int) -> bytes:
    ss = 4                                   # 4x4 samples per pixel: smooth edges
    n = size * ss
    r = 0.22 * n                             # corner radius
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            acc = [0.0, 0.0, 0.0, 0.0]
            for sy in range(ss):
                for sx in range(ss):
                    px, py = x * ss + sx + 0.5, y * ss + sy + 0.5
                    # inside the rounded square?
                    cx = min(max(px, r), n - r)
                    cy = min(max(py, r), n - r)
                    if (px - cx) ** 2 + (py - cy) ** 2 > r * r:
                        continue
                    t = (px + py) / (2 * n)
                    col = (int(46 + 40 * t), int(196 - 70 * t), int(140 - 10 * t))      # green -> teal
                    # the play triangle
                    ax, ay, bx, by, qx, qy = 0.38 * n, 0.27 * n, 0.38 * n, 0.73 * n, 0.76 * n, 0.5 * n
                    d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
                    d2 = (px - qx) * (by - qy) - (bx - qx) * (py - qy)
                    d3 = (px - ax) * (qy - ay) - (qx - ax) * (py - ay)
                    if (d1 <= 0 and d2 <= 0 and d3 <= 0) or (d1 >= 0 and d2 >= 0 and d3 >= 0):
                        col = (255, 255, 255)
                    acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255
            k = ss * ss
            a = acc[3] / k
            if a:
                row += bytes((int(acc[0] / (acc[3] / 255)), int(acc[1] / (acc[3] / 255)), int(acc[2] / (acc[3] / 255)), int(a)))
            else:
                row += b"\0\0\0\0"
        rows.append(b"\0" + bytes(row))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + \
        chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")


def ico(sizes=(16, 32, 48, 256)) -> bytes:
    images = [png(s) for s in sizes]
    head = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    for s, data in zip(sizes, images):
        entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return head + entries + b"".join(images)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    with open(f"{out}/player.ico", "wb") as handle:
        handle.write(ico())
    import os

    for name, s in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
        folder = os.path.join(out, "android", "src", "main", "res", "mipmap-" + name)
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, "icon.png"), "wb") as handle:
            handle.write(png(s))
    print("icons written to", out)
