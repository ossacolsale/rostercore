"""Build the application profile schema from the same catalogue used by the UI."""
import json

def write_operator_schema(root, obj, enum, label, ids):
    catalogue = json.loads((root / 'playground/operator-capabilities.json').read_text())
    actions = catalogue['actions']
    def text(maximum):
        return {'type': 'string', 'minLength': 1, 'maxLength': maximum}
    types = {
        'boolean': {'type': 'boolean'},
        'ids': ids,
        'string': label,
        'number': {'type': 'integer', 'minimum': 1, 'maximum': 93},
    }
    options = []
    for action, definition in actions.items():
        step = obj({
            'target': enum(*definition['targets']),
            'instruction': text(300),
            'completion': enum(*catalogue['conditions']),
        }, ['target', 'instruction', 'completion'])
        step['allOf'] = [{
            'if': {'properties': {'completion': enum('VALID_INPUT')}},
            'then': {'properties': {'target': enum(*(target for target in definition['targets'] if target in {
                'absence.person', 'absence.start', 'absence.end', 'generation.start',
                'generation.end', 'regeneration.start', 'completion.date', 'ai.request',
            }))}},
        }] if any(target in {'absence.person', 'generation.start', 'regeneration.start', 'completion.date', 'ai.request'}
                  for target in definition['targets']) else [{
            'properties': {'completion': enum('CONTINUE')},
        }]
        options.append(obj({
            'id': enum(action), 'label': text(80), 'icon': enum(*catalogue['icons']),
            'showOptions': {'type': 'boolean'},
            'defaults': obj({key: enum(*values) if isinstance(values, list) else types[values]
                             for key, values in definition['defaults'].items()}),
            'guide': obj({
                'launch': enum('AUTO', 'ON_REQUEST'),
                'steps': {'type': 'array', 'minItems': 1, 'maxItems': 10, 'items': step},
            }, ['launch', 'steps']),
        }, ['id']))
    profile = obj({
        'format': enum('rostercore.operator-profile'), 'schemaVersion': enum(1),
        'name': text(96), 'initialAction': enum(*actions),
        'actions': {'type': 'array', 'minItems': 1, 'maxItems': len(actions), 'items': {'oneOf': options}},
    }, ['format', 'schemaVersion', 'name', 'initialAction', 'actions'])
    document = {'$schema': 'http://json-schema.org/draft-07/schema#', **profile}
    (root / 'schemas/operator-profile.schema.json').write_text(json.dumps(document, indent=2) + '\n')
