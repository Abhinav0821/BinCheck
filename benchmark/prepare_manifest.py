"""Apply visually reviewed region groupings to the published semantic labels."""
import json
from pathlib import Path
root = Path(__file__).resolve().parents[1] / 'data' / 'benchmark'
source = json.loads((root/'source-manifest.json').read_text())
annotations = json.loads(Path(__file__).with_name('annotations.json').read_text())
for row in source:
    row['regions'] = annotations[row['id']]
    row['sourceExpectedContaminated'] = row['expectedContaminated']
    if row['id'] == 'tuw-08':
        row['expectedContaminated'] = True
        row['annotationNote'] = 'Wooden food sticks and printed tag are visible; dry wood/packaging under the India rulebook, despite organic source class.'
challenge_path=root/'challenge-source.json'
if challenge_path.exists():
    accepted=json.loads(Path(__file__).with_name('challenge-annotations.json').read_text())
    for candidate in json.loads(challenge_path.read_text()):
        if candidate['id'] in accepted:
            candidate.update(accepted[candidate['id']]); source.append(candidate)
taco_path=root/'taco-source.json'
if taco_path.exists():
    source.extend(json.loads(taco_path.read_text()))
(root/'manifest.json').write_text(json.dumps(source,indent=2)+'\n')
print(f'Prepared {len(source)} reviewed photos.')
