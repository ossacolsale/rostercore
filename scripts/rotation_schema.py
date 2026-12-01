def extend_rotation(defs, scenario, result, obj, arr, enum, ref, s, id_, integer, date, ids, label):
    slot = obj({'selector': ref('selector'), 'shiftIds': {**ids, 'minItems': 1}}, ['selector', 'shiftIds'])
    base = {'id': id_, 'label': label, 'startOn': date, 'scope': ref('scope'), 'priority': integer}
    defs['rotationRule'] = {'oneOf': [
        obj({**base, 'event': enum('DAY', 'SHIFT'), 'group': slot, 'size': {'type': 'integer', 'minimum': 2, 'maximum': 6}},
            ['id', 'startOn', 'priority', 'event', 'group', 'size']),
        obj({**base, 'event': enum('DAY'), 'positions': {'type': 'array', 'minItems': 2, 'maxItems': 6, 'items': slot}},
            ['id', 'startOn', 'priority', 'event', 'positions']),
    ]}
    combination = {**ids, 'minItems': 2, 'maxItems': 6}
    snapshot = obj({'ruleId': id_, 'date': date, 'fingerprint': s,
                    'combinations': {'type': 'array', 'minItems': 1, 'maxItems': 50000, 'items': combination}},
                   ['ruleId', 'date', 'fingerprint', 'combinations'])
    scenario['properties']['rotationRules'] = {'type': 'array', 'maxItems': 16, 'items': ref('rotationRule')}
    scenario['properties']['history']['properties']['rotationSnapshots'] = arr(snapshot)
    result['properties']['rotations'] = {'type': 'array'}
