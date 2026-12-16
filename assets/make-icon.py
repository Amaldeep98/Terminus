# Draws the Terminus app icon (terminal window: red, yellow, blue dots and a >_ prompt) and builds terminus.icns.
# Full-bleed dark square: macOS 26 rounds it itself (and puts icons with transparent edges on a light plate).
from PIL import Image, ImageDraw
import subprocess, shutil, os
K = 4; N = 1024 * K
img = Image.new('RGBA', (N, N), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
S = lambda v: int(round(v * K))
d.rectangle([0, 0, N, N], fill=(20, 28, 39, 255))
T = lambda v: 512 + (v - 512) * 1.1   # content scale around the centre

for cx, col in ((257, (255, 95, 87, 255)), (411, (245, 180, 0, 255)), (565, (47, 140, 255, 255))):
    r = 51 * 1.1
    d.ellipse([S(T(cx) - r), S(T(261) - r), S(T(cx) + r), S(T(261) + r)], fill=col)

W = 46 * 1.1
def stroke(points):
    pts = [(T(x), T(y)) for x, y in points]
    d.line([(S(x), S(y)) for x, y in pts], fill=(255, 255, 255, 255), width=S(W), joint='curve')
    for x, y in (pts[0], pts[-1]):
        d.ellipse([S(x - W / 2), S(y - W / 2), S(x + W / 2), S(y + W / 2)], fill=(255, 255, 255, 255))
stroke([(330, 492), (452, 560), (330, 628)])
stroke([(486, 694), (640, 694)])

big = img.resize((1024, 1024), Image.LANCZOS)
here = os.path.dirname(os.path.abspath(__file__))
big.save(os.path.join(here, 'icon.png'))
iset = os.path.join(here, 'terminus.iconset'); shutil.rmtree(iset, ignore_errors=True); os.makedirs(iset)
for s in (16, 32, 128, 256, 512):
    big.resize((s, s), Image.LANCZOS).save(f'{iset}/icon_{s}x{s}.png')
    big.resize((s * 2, s * 2), Image.LANCZOS).save(f'{iset}/icon_{s}x{s}@2x.png')
subprocess.run(['iconutil', '-c', 'icns', iset, '-o', os.path.join(here, 'terminus.icns')], check=True)
shutil.rmtree(iset)
print('ok')
