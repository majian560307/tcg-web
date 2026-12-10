# -*- coding: utf-8 -*-
"""生成卡面/海报的手机尺寸变体：
   cards/<name>.webp (1024x1536) -> cards/m/<name>.webp (512w)
   cinema-posters/*.webp        -> cinema-posters/m/*.webp (512w)
幂等：目标已存在且不旧于源则跳过。
"""
import os, sys, glob
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = int(sys.argv[1]) if len(sys.argv) > 1 else 512
Q = int(sys.argv[2]) if len(sys.argv) > 2 else 82

JOBS = [
    ("public/cards", "public/cards/m"),
    ("public/cinema-posters", "public/cinema-posters/m"),
]

def conv(src, dst):
    if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
        return None
    im = Image.open(src).convert("RGB")
    if im.width > W:
        im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
    im.save(dst, "WEBP", quality=Q, method=6)
    return os.path.getsize(dst)

tot_src = tot_dst = n = 0
for sd, dd in JOBS:
    if not os.path.isdir(sd):
        continue
    os.makedirs(dd, exist_ok=True)
    for f in sorted(glob.glob(os.path.join(sd, "*"))):
        if os.path.isdir(f) or not f.lower().endswith((".webp", ".png", ".jpg")):
            continue
        dst = os.path.join(dd, os.path.splitext(os.path.basename(f))[0] + ".webp")
        got = conv(f, dst)
        tot_src += os.path.getsize(f)
        tot_dst += os.path.getsize(dst)
        n += 1
        if got is not None:
            print("  new", os.path.basename(dst), round(got / 1024), "KB")

print(f"\n{n} 张  源 {tot_src/1048576:.1f} MB -> 变体 {tot_dst/1048576:.2f} MB "
      f"（{100 - tot_dst*100/max(1,tot_src):.0f}% 更小，{tot_src/max(1,tot_dst):.1f}x）")
