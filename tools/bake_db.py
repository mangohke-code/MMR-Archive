"""사이트가 읽는 표를 data/db/*.json 으로 굽는다 (2026-12-12).

방문자가 들어올 때마다 데이터베이스에서 표를 받으면, 데이터베이스가 멈췄을 때 사이트 전체가
로딩 화면에서 멈춘다(2026-12 Supabase 무료 플랜 일시 정지). 그래서 읽기만 하는 표는 미리 파일로
구워 둔다. 사이트는 데이터베이스에서 먼저 받고, 답이 없거나 늦으면 이 파일을 읽는다(common.js fetchAll).

- GitHub 작업(.github/workflows/bake-db.yml)이 주기적으로 돌린다. 손으로:  python tools/bake_db.py
- 주소와 키는 사이트가 이미 공개로 쓰는 anon 키(js/config.js)에서 읽는다. 읽기 권한만 있는 키다.
- 표마다 사이트(common.js fetchAll)와 같은 정렬로 받는다. 1000행씩 나눠 받는 표는 정렬이 꼭 있어야
  쪽 경계에서 행이 겹치거나 빠지지 않는다.
- data/db/index.json = { "tables": { 표 이름: [파일, 해시] }, "baked": 구운 시각 }.
  사이트는 이 목록을 먼저 받고, 표 파일은 해시를 붙여 받는다(내용이 바뀔 때만 새로 받음).
- 내용이 그대로면 파일을 다시 쓰지 않는다(구운 시각도 그대로) - 바뀐 게 없으면 커밋도 생기지 않는다.
- 한 표라도 못 받으면 아무 파일도 고치지 않고 실패로 끝난다. 빈 표로 덮어써서 사이트가 비는 일을 막는다.
"""

import gzip
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'db')
PAGE = 1000

# 표 이름 -> (파일 이름, 정렬 칸). 사이트 common.js 의 fetchAll 부르는 곳과 맞춘다.
TABLES = {
    '메인_링크': ('main-links', '순서'),
    '메인_공지': ('main-notice', '순서'),
    '픽업_기록': ('pickup', '시작일'),
    '유니크_코스튬': ('costume', None),
    '캐릭터_도감': ('codex', '번호'),
    'IMG_니케': ('img-nikke', None),
    'IMG_아이콘': ('img-icon', None),
    'IMG_챕터': ('img-chapter', None),
    '메인_업데이트': ('main-update', None),
    '메인_이벤트': ('main-event', '시작일'),
    '스테이지_정보': ('stage', '번호'),
    '기념품': ('souvenir', None),
    '솔로_레이드': ('soloraid', '시즌'),
}


def config():
    src = open(os.path.join(ROOT, 'js', 'config.js'), encoding='utf-8').read()
    url = re.search(r'https://[a-z0-9]+\.supabase\.co', src)
    key = re.search(r'eyJ[A-Za-z0-9_.-]+', src)
    if not url or not key:
        sys.exit('js/config.js 에서 주소나 키를 못 찾았다')
    return url.group(0), key.group(0)


def get(url, key, attempts=3):
    # 압축해서 받는다 - 한 번 구울 때 Supabase 전송량이 0.78MB 에서 0.09MB 로 준다(urllib 은 직접 풀어야 한다)
    req = urllib.request.Request(url, headers={
        'apikey': key, 'Authorization': 'Bearer ' + key, 'Accept-Encoding': 'gzip'})
    for i in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
                if r.headers.get('Content-Encoding') == 'gzip':
                    body = gzip.decompress(body)
                return json.loads(body)
        except Exception as e:   # 잠깐 끊긴 것은 다시 시도한다
            if i == attempts - 1:
                raise
            print(f'  다시 시도 ({e})')
            time.sleep(10)


def fetch_table(base, key, table, order):
    rows = []
    while True:
        q = {'select': '*', 'offset': str(len(rows)), 'limit': str(PAGE)}
        if order:
            q['order'] = order + '.asc'
        part = get(f'{base}/rest/v1/{urllib.parse.quote(table)}?{urllib.parse.urlencode(q)}', key)
        rows += part
        if len(part) < PAGE:
            return rows
        if not order:
            sys.exit(f'{table}: 1000행이 넘는데 정렬 칸이 없다 - TABLES 에 정렬 칸을 적어야 한다')


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def main():
    base, key = config()
    os.makedirs(OUT, exist_ok=True)
    baked = {}
    for table, (name, order) in TABLES.items():
        rows = fetch_table(base, key, table, order)
        body = dump(rows)
        baked[table] = (name, body, hashlib.sha1(body.encode('utf-8')).hexdigest()[:12])
        print(f'{table}: {len(rows)}행')

    index_path = os.path.join(OUT, 'index.json')
    try:
        old = json.load(open(index_path, encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    tables = {t: [f'{n}.json', h] for t, (n, _, h) in baked.items()}
    if old.get('tables') == tables:
        print('바뀐 표 없음')
        return
    for table, (name, body, h) in baked.items():
        if (old.get('tables') or {}).get(table) != [f'{name}.json', h]:
            with open(os.path.join(OUT, f'{name}.json'), 'w', encoding='utf-8', newline='\n') as f:
                f.write(body)
            print(f'  새로 씀: {name}.json')
    index = {'tables': tables, 'baked': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
    with open(index_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(index, ensure_ascii=False, indent=1) + '\n')
    print('data/db/index.json 갱신')


if __name__ == '__main__':
    main()
