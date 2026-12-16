# Draws the Terminus app icon from the same pixel sprite as the sidebar mascot, and builds terminus.icns.
# Full-bleed dark square: macOS 26 rounds it itself (and puts icons with transparent edges on a light plate).
from PIL import Image, ImageDraw
import subprocess, shutil, os
BODY, BODY_D = (215, 119, 87, 255), (185, 95, 66, 255)
EYE = (26, 18, 16, 255)
WIZ = {'p': (124, 108, 240, 255), 'd': (95, 79, 214, 255), 'y': (245, 197, 66, 255), 's': (255, 226, 122, 255)}
WIZ_ROWS = ['.........pp.........', '........pppp........', '.......ppsppp.......', '......pppppspp......',
            '......yyyyyyyy......', '...dddddddddddddd...']
CELL = 40
N = 1024
img = Image.new('RGBA', (N, N), (20, 28, 39, 255))
d = ImageDraw.Draw(img)
ox, oy = (N - 20 * CELL) // 2, (N - 16 * CELL) // 2 + 6      # sprite is 20 cells wide, 16 rows tall
def cell(x, y, w, h, c): d.rectangle([ox + x * CELL, oy + y * CELL, ox + (x + w) * CELL - 1, oy + (y + h) * CELL - 1], fill=c)
d.rectangle([ox + 4 * CELL, oy + 17 * CELL - 8, ox + 16 * CELL, oy + 17 * CELL + 14], fill=(10, 14, 20, 255))   # ground shadow
for x in (4, 6, 13, 15): cell(x, 14, 1, 2, BODY_D)                       # legs
cell(0, 10, 20, 3, BODY)                                                   # arms + body bar
cell(3, 5, 14, 4, BODY)                                                    # head
cell(5, 7, 2, 2, EYE); cell(13, 7, 2, 2, EYE)                              # eyes
for y, row in enumerate(WIZ_ROWS):                                         # wizard hat
    for x, c in enumerate(row):
        if c in WIZ: cell(x, y, 1, 1, WIZ[c])
img.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icon.png'))
here = os.path.dirname(os.path.abspath(__file__))
iset = os.path.join(here, 'terminus.iconset'); shutil.rmtree(iset, ignore_errors=True); os.makedirs(iset)
for s in (16, 32, 128, 256, 512):
    img.resize((s, s), Image.LANCZOS).save(f'{iset}/icon_{s}x{s}.png')
    img.resize((s * 2, s * 2), Image.LANCZOS).save(f'{iset}/icon_{s}x{s}@2x.png')
subprocess.run(['iconutil', '-c', 'icns', iset, '-o', os.path.join(here, 'terminus.icns')], check=True)
shutil.rmtree(iset)
print('ok')
