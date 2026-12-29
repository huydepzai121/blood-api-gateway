#!/usr/bin/env python3
"""Picks the console's texts out of New API's translations (AGPL-3.0, by the New API contributors).

usage: tools/locales.py NEW_API_DIR   writes web/public/locales/*.json; web/locales-extra.json has the
texts that only this console uses. A changing number is # in the English text and {0}, {1} … in the translation.
"""
import glob, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Names that stay as they are: the product, and groups that people set up.
NAMES = {'New API', 'default', 'vip', 'svip', 'root'}

def literals(src):
    """String literals, with interpolations as #, and those inside the interpolations."""
    i = 0
    while (i := src.find('"', i)) >= 0:
        i += 1; out = ''
        while src[i] not in '"\n':
            c = src[i]
            if c == '\\': out += {'n': '\n', 't': '\t'}.get(src[i+1], src[i+1]); i += 2
            elif src.startswith('$$', i): out += '\1'; i += 2
            elif src.startswith('${', i):
                depth = 1; i += 2; begin = i
                while depth:
                    if src[i] == '"':
                        i += 1
                        while src[i] != '"': i += 2 if src[i] == '\\' else 1
                    depth += {'{': 1, '}': -1}.get(src[i], 0); i += 1
                out += '#'
                yield from literals(src[begin:i - 1] + '\n')
            elif c == '$' and re.match(r'[a-z_]', src[i+1]):
                i += 1
                while re.match(r'\w', src[i]): i += 1
                out += '#'
            else: out += c; i += 1
        i += 1
        yield out.replace('\1#', '#').replace('\1', '$')

def main(new_api):
    used = set()
    for f in glob.glob(ROOT + '/web/console/*.blood') + glob.glob(ROOT + '/server/*.blood'):
        text = re.sub(r"'(\\.|[^'\\])'", "0", re.sub(r'^\s*//.*$', '', open(f).read(), flags=re.M))
        for t in literals(text): used.add(t); used.add(t.strip()); used.add(re.sub(r'\{\{\s*\w+\s*\}\}', '#', t))
    used -= NAMES
    extra = json.load(open(ROOT + '/web/locales-extra.json'))
    out = ROOT + '/web/public/locales'; os.makedirs(out, exist_ok=True)
    known = set()
    # A few English texts are written differently from the key they are stored under.
    english = {k: v for k, v in json.load(open(new_api + '/web/src/i18n/locales/en.json'))['translation'].items() if k != v and '{{' not in k}
    for f in sorted(glob.glob(new_api + '/web/src/i18n/locales/*.json')):
        lang = os.path.basename(f)[:-5]
        if lang == 'en': continue
        table = {}
        for key, value in json.load(open(f))['translation'].items():
            names = re.findall(r'\{\{\s*(\w+)\s*\}\}', key)
            plain = re.sub(r'\{\{\s*\w+\s*\}\}', '#', key)
            shown = english.get(key)
            if shown in used and value and value != key: known.add(shown); table[shown] = value
            if plain not in used or not value or value == key: known.add(plain); continue
            known.add(plain)
            table[plain] = re.sub(r'\{\{\s*(\w+)\s*\}\}', lambda m: '{%d}' % names.index(m[1]) if m[1] in names else m[0], value)
        table.update({k: v for k, v in extra.get(lang, {}).items()})
        json.dump(table, open(f'{out}/{lang}.json', 'w'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
        print(lang, len(table))
    if '-v' in sys.argv:
        for t in sorted(used - known - set(extra.get('vi', {}))):
            if re.search(r'[A-Za-z]{2,} ?', t) and (re.match(r'^[A-Z#][a-z#]', t) and (' ' in t or t.isalpha())): print(repr(t))

main(sys.argv[1])
