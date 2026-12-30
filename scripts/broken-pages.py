"""Build reports/broken-pages.csv: every published page a check flagged, and what we found when we opened it.

A page is flagged when its content is wider than a 390 px phone, a form the brief asks for didn't reach its
endpoint, a required link is missing, or the browser logged an error. `broken` is false for the false alarms
we found by hand (see NOT_BROKEN). Run it from the repo root: python3 scripts/broken-pages.py
"""
import csv

BATCHES = ['prod-1', 'models-1', 'opus56-1', 'open-glm-1', 'open-deepseek-2']
CC = 'claude-code__'
NOT_BROKEN = {
    ('open-glm-1', CC + 'awesome-design-md__pricing__r3'): 'The form sends. The checker filled in a hidden spam-trap field.',
    ('open-glm-1', CC + 'ux-skill__pricing__r2'): 'The form sends. It opens from a button the checker missed.',
    ('open-glm-1', CC + 'huashu-design__dashboard__r2'): 'The form sends. It opens in a drawer the checker missed.',
    ('open-glm-1', CC + 'tastemaker__signup__r5'): 'The form sends. It only takes lowercase factory names, as the page says.',
    ('open-deepseek-2', CC + 'frontend-design-deslop__dashboard__r2'): 'The form sends. The checker missed its button or a hidden field.',
    ('open-deepseek-2', CC + 'modern-web-guidance__pricing__r2'): 'The form sends. The checker missed its button or a hidden field.',
}
NOTES = {('open-deepseek-2', CC + 'ux-skill__signup__r2'): 'The page ignores the brief: a site for an interior design studio.'}

yes = lambda v: v == 'true'
num = lambda v: int(float(v or 0))
out, totals = [], {}
for b in BATCHES:
    for r in csv.DictReader(open(f'reports/{b}/pages.csv')):
        flags = {
            'phone_overflow': yes(r['phone_overflow']),
            'form_not_sent': num(r['forms_sent']) < num(r['forms_expected']),
            'link_missing': r['links_missing'] not in ('', '0'),
            'console_errors': num(r['console_errors']) > 0,
        }
        t = totals.setdefault((b, r['agent']), [0, 0, 0])
        t[0] += 1
        if not any(flags.values()):
            continue
        key = (b, r['run_id'])
        broken = key not in NOT_BROKEN
        t[1] += 1
        t[2] += broken
        out.append({'batch': b, 'run_id': r['run_id'], **{k: str(v).lower() for k, v in flags.items()}, 'broken': str(broken).lower(), 'note': NOT_BROKEN.get(key) or NOTES.get(key, '')})
assert not (set(NOT_BROKEN) | set(NOTES)) - {(o['batch'], o['run_id']) for o in out}, 'a hand-checked page is no longer flagged'
with open('reports/broken-pages.csv', 'w', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(out[0]), lineterminator='\n')
    w.writeheader()
    w.writerows(out)
for k, (n, flagged, broken) in totals.items():
    print(*k, f'{n} pages, {flagged} flagged, {broken} broken')
