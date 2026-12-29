"""Tile tour screenshots into 2x2 contact sheets so a whole page can be reviewed in a few images.

    python3 sheet.py <outprefix> shot1 shot2 ...   (names without .png; needs Pillow)
"""
import sys
from PIL import Image

prefix, names = sys.argv[1], sys.argv[2:]
ims = [Image.open(n + '.png').convert('RGB') for n in names]
w, h = ims[0].size
tw = 720 if w > 700 else w
th = int(h * tw / w)
cols = 2 if w > 700 else 4
ims = [im.resize((tw, th)) for im in ims]
per = cols * 2 if w > 700 else cols
for k in range(0, len(ims), per):
    part = ims[k:k + per]
    rows = (len(part) + cols - 1) // cols
    sheet = Image.new('RGB', (tw * cols, th * rows), 'white')
    for i, im in enumerate(part):
        sheet.paste(im, ((i % cols) * tw, (i // cols) * th))
    sheet.save(f'{prefix}{k // per}.png')
print('sheets:', (len(ims) + per - 1) // per)
