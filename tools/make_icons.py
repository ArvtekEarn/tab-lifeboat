"""Draw the toolbar icons (16/48/128 px) without PIL: blue rounded square, white boat + sail."""
import struct, zlib, sys
def inside(px, py, poly):
    c = False; n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > py) != (y2 > py) and px < (x2 - x1) * (py - y1) / (y2 - y1) + x1: c = not c
    return c
def icon(s):
    hull = [(.2, .62), (.8, .62), (.68, .8), (.32, .8)]; sail = [(.5, .15), (.5, .56), (.25, .56)]; jib = [(.54, .25), (.54, .56), (.74, .56)]
    rows = []
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            u, v = (x + .5) / s, (y + .5) / s
            r = .2; cx = min(max(u, r), 1 - r); cy = min(max(v, r), 1 - r)
            if (u - cx) ** 2 + (v - cy) ** 2 > r * r: row += bytes([0, 0, 0, 0]); continue
            col = (47, 95, 208)
            if inside(u, v, hull) or inside(u, v, sail): col = (255, 255, 255)
            elif inside(u, v, jib): col = (220, 230, 255)
            row += bytes(col + (255,))
        rows.append(bytes(row))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', s, s, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b'')
for s in (16, 48, 128): open(f'{sys.argv[1]}/{s}.png', 'wb').write(icon(s))
