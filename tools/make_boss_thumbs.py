"""솔로 레이드 보스 목록에 쓸 작은 그림을 만든다.

img/boss/<시즌 폴더>/full_*.png  ->  같은 폴더의 thumb_*.webp

목록 칸은 166px 인데 원본(1000px 안팎 PNG)을 그대로 쓰면 탭을 여는 순간 52MB 를 받는다.
사이트(js/soloraid.js bossThumb)가 파일 이름만 바꿔 부르니 DB 주소는 원본 그대로 두면 된다.
작은 그림이 없으면 사이트가 원본을 부르므로, 새 보스를 넣고 이걸 안 돌려도 화면은 나온다.

원본은 작업 폴더에 없어도 된다(커밋된 것에서 읽는다). 이미 있는 것은 건너뛴다.

사용법:  python tools/make_boss_thumbs.py
"""
import io
import os
import subprocess

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZE = 480   # 166px 칸의 2~3배 화면, 휴대폰의 넓은 칸까지 선명한 크기


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=True).stdout


def sources():
    """커밋된 원본 + 작업 폴더에만 있는 새 원본"""
    out = set(git('ls-tree', '-r', '-z', '--name-only', 'HEAD', 'img/boss').decode('utf-8').split('\0'))
    for d, _, files in os.walk(os.path.join(ROOT, 'img', 'boss')):
        out |= {os.path.relpath(os.path.join(d, f), ROOT).replace(os.sep, '/') for f in files}
    return sorted(p for p in out if os.path.basename(p).startswith('full_') and p.endswith('.png')), out


def main():
    srcs, have = sources()
    before = after = made = 0
    for src in srcs:
        folder, name = src.rsplit('/', 1)
        dst = f"{folder}/thumb_{name[len('full_'):-len('.png')]}.webp"
        if dst in have:
            continue
        path = os.path.join(ROOT, src)
        data = open(path, 'rb').read() if os.path.exists(path) else git('show', 'HEAD:' + src)
        im = Image.open(io.BytesIO(data)).convert('RGBA')
        # 칸을 꽉 채워 자르므로(object-fit: cover) 짧은 변을 기준으로 줄인다
        k = SIZE / min(im.size)
        if k < 1:
            im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        out = os.path.join(ROOT, dst)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        im.save(out, 'WEBP', quality=88, method=6)
        before += len(data)
        after += os.path.getsize(out)
        made += 1
    print(f'{made}장 만듦 (전체 {len(srcs)}장): {before / 1e6:.1f}MB -> {after / 1e6:.2f}MB')


if __name__ == '__main__':
    main()
