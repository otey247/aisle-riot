# python3 tools/sheet.py out.png cols a.png b.png …   tiles screenshots for a quick look
import sys
from PIL import Image
out, cols, names = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
ims = [Image.open(n).convert('RGB') for n in names]
w, h = ims[0].size
s = Image.new('RGB', (w * cols, h * ((len(ims) + cols - 1) // cols)))
for i, im in enumerate(ims): s.paste(im, ((i % cols) * w, (i // cols) * h))
s.save(out)
