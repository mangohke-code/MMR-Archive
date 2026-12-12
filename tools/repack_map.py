"""캠페인 맵 glb(챕터별)를 웹용으로 압축해 3D 모델 저장소 map/ 에 넣는다.

원본: 리소스\\캠페인 맵\\chapterN.glb · chapterN_lightmapK.png · chapterN.json
출력: 업로드용 보스 3D\\map\\chN.glb(gzip) · chN_lightmapK.webp
      정보모음-web\\data\\stagemap\\chN.json · index.json

파이프라인: 재질 extras 의 라이트맵 이름을 webp 로 고침 -> glb_webp.py -> gltf-transform meshopt -> gzip.
라이트맵 PNG 는 선형 값(÷ lightmapScale)을 담은 그림이라 색공간 변환 없이 webp 로만 바꾼다.

사용법:  python tools/repack_map.py [챕터 ...]     (없으면 원본 폴더의 챕터 전부)
"""
import gzip
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile

from PIL import Image

WEB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = os.path.dirname(WEB)
SRC = os.environ.get('MAP_SRC') or os.path.join(BASE, '리소스', '캠페인 맵')
OUT = os.path.join(BASE, '업로드용 보스 3D', 'map')
POINTS = os.path.join(WEB, 'data', 'stagemap')
WEBP = os.path.join(WEB, 'tools', 'glb_webp.py')
GT = ['npx', '--yes', '@gltf-transform/cli@latest']


def run(args):
    r = subprocess.run(args, capture_output=True, text=True, shell=(os.name == 'nt'),
                       encoding='utf-8', errors='replace')
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout)[-800:])


def read_glb(path):
    d = open(path, 'rb').read()
    jl = struct.unpack_from('<I', d, 12)[0]
    js = json.loads(d[20:20 + jl].decode('utf-8'))
    rest = d[20 + jl:]
    return js, rest


def write_glb(path, js, rest):
    j = json.dumps(js, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    j += b' ' * (-len(j) % 4)
    body = struct.pack('<II', len(j), 0x4E4F534A) + j + rest
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body)


def main():
    want = sys.argv[1:]
    chapters = sorted(int(m.group(1)) for f in os.listdir(SRC)
                      if (m := re.fullmatch(r'chapter(\d+)\.glb', f)))
    if want:
        chapters = [c for c in chapters if str(c) in want]
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(POINTS, exist_ok=True)
    idx_path = os.path.join(POINTS, 'index.json')
    index = json.load(open(idx_path, encoding='utf-8')) if os.path.exists(idx_path) else {'chapters': {}}
    tmp = tempfile.mkdtemp(prefix='repackmap')
    try:
        for ch in chapters:
            src = os.path.join(SRC, 'chapter%d.glb' % ch)
            js, rest = read_glb(src)
            # 라이트맵 그림: chapterN_lightmapK.png -> chN_lightmapK.webp
            renamed = {}
            for m in js.get('materials', []):
                ex = m.get('extras') or {}
                lm = ex.get('lightmap')
                if not lm:
                    continue
                if lm not in renamed:
                    new = re.sub(r'^chapter(\d+)_', r'ch\1_', os.path.splitext(lm)[0]) + '.webp'
                    img = Image.open(os.path.join(SRC, lm)).convert('RGB')
                    img.save(os.path.join(OUT, new), 'WEBP', quality=92, method=6)
                    renamed[lm] = new
                ex['lightmap'] = renamed[lm]
            a = os.path.join(tmp, 'a.glb')
            w = os.path.join(tmp, 'w.glb')
            c = os.path.join(tmp, 'c.glb')
            write_glb(a, js, rest)
            run([sys.executable, WEBP, a, w])
            run(GT + ['meshopt', w, c, '--level', 'medium'])
            dst = os.path.join(OUT, 'ch%d.glb' % ch)
            with open(c, 'rb') as fi, open(dst, 'wb') as fo:
                fo.write(gzip.compress(fi.read(), 9))
            # 좌표: 그대로 옮기되 줄바꿈 없이
            pts = json.load(open(os.path.join(SRC, 'chapter%d.json' % ch), encoding='utf-8'))
            pts['model'] = 'ch%d.glb' % ch
            with open(os.path.join(POINTS, 'ch%d.json' % ch), 'w', encoding='utf-8', newline='\n') as f:
                json.dump(pts, f, ensure_ascii=False, separators=(',', ':'))
            old = index['chapters'].get(str(ch), {})
            index['chapters'][str(ch)] = {
                'model': 'map/ch%d.glb' % ch, 'points': 'ch%d.json' % ch, 'v': int(old.get('v', 0)) + 1}
            lm_size = sum(os.path.getsize(os.path.join(OUT, n)) for n in renamed.values())
            print('챕터 %-3d %5.1f MB -> glb %4.1f MB + 라이트맵 %4.2f MB' % (
                ch, os.path.getsize(src) / 1e6, os.path.getsize(dst) / 1e6, lm_size / 1e6))
        index['chapters'] = dict(sorted(index['chapters'].items(), key=lambda kv: int(kv[0])))
        with open(idx_path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(index, f, ensure_ascii=False, indent=1)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
