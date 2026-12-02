"""Original deterministic model examples for the 2 Dec 2026 research sprint.
Run with Python 3.10+ in a clean checkout: python3 football_model_examples.py
Inputs below are invented. No downloads or packages are required.
"""
from itertools import combinations
from math import ceil, exp, log
from statistics import median


def action_delta(before, after, possession_changed=False):
    """Pairs contain scoring and conceding probabilities for the team in possession."""
    score, concede = after
    if possession_changed:
        score, concede = concede, score
    return (score - concede) - (before[0] - before[1])


def translate(source_rate, route_pairs, prior_weight=10, offset=0.1):
    """Shrink mean log change towards no change. Each pair is (source, destination)."""
    changes = [log((dest + offset) / (src + offset)) for src, dest in route_pairs]
    factor = exp(sum(changes) / (len(changes) + prior_weight))
    return max(0, (source_rate + offset) * factor - offset)


def available_rate(states, prior_available, prior_games=5):
    """Only documented available and unavailable states count as observed outcomes."""
    known = [s for s in states if s in ('available', 'unavailable')]
    return (known.count('available') + prior_available * prior_games) / (len(known) + prior_games)


def comparable_fixed_fee(deals):
    """Call on pre-filtered comparable deals expressed in same currency and vintage."""
    fees = [d['fixed'] for d in deals if d['type'] == 'permanent' and d['fixed'] is not None]
    return median(fees) if fees else None


def coach_style_distance(target, observed, weights):
    """Distances use features scaled from the training population, weights total one."""
    if target.keys() != observed.keys() or target.keys() != weights.keys():
        raise ValueError('Style features must align')
    return sum(weights[k] * abs(target[k] - observed[k]) for k in weights)


def corner_zone_rate(zone_count, coded_corners, league_prior, strength=8):
    return (zone_count + strength * league_prior) / (coded_corners + strength)


def feasible_pair(candidates, budget):
    """Illustrative two-role plan. Each candidate fills one nominated role."""
    feasible = [pair for pair in combinations(candidates, 2)
                if {c['role'] for c in pair} == {'RB', 'CB'}
                and sum(c['cost'] for c in pair) <= budget]
    if not feasible:
        return None
    chosen = max(feasible, key=lambda pair: sum(c['points'] for c in pair))
    return [c['id'] for c in chosen]


def interval_radius(residuals, coverage):
    """Absolute residuals come from a separate calibration block."""
    if not residuals or not 0 < coverage < 1:
        return None
    rank = ceil((len(residuals) + 1) * coverage)
    if rank > len(residuals):
        return None
    return sorted(abs(r) for r in residuals)[rank - 1]


def demo():
    pool = [dict(id='A', role='RB', cost=70, points=8),
            dict(id='B', role='CB', cost=50, points=7),
            dict(id='C', role='RB', cost=40, points=6)]
    deals = [dict(type='permanent', fixed=0), dict(type='permanent', fixed=200000),
             dict(type='permanent', fixed=None), dict(type='loan', fixed=40000)]
    actual = {
        'turnover_delta': round(action_delta((.10, .02), (.14, .01), True), 3),
        'destination_rate_no_route_data': round(translate(2.4, []), 3),
        'destination_rate_two_moves': round(translate(2.4, [(2, 1), (4, 2)]), 3),
        'available_rate': available_rate(['available', 'unknown', 'unavailable'], .8),
        'comparable_fixed_fee': comparable_fixed_fee(deals),
        'coach_style_distance': coach_style_distance({'press': 1}, {'press': .25}, {'press': 1}),
        'near_zone_share': corner_zone_rate(6, 12, .25),
        'affordable_pair': feasible_pair(pool, 100),
        'infeasible_pair': feasible_pair(pool, 80),
        'radius_90pct': interval_radius(list(range(1, 20)), .9),
        'insufficient_calibration': interval_radius([1, 2], .9),
    }
    assert actual['turnover_delta'] == -.21
    assert actual['destination_rate_no_route_data'] == 2.4
    assert 2 < actual['destination_rate_two_moves'] < 2.4
    assert actual['available_rate'] == 5/7
    assert actual['comparable_fixed_fee'] == 100000
    assert actual['coach_style_distance'] == .75
    assert actual['near_zone_share'] == .4
    assert actual['affordable_pair'] == ['B', 'C']
    assert actual['infeasible_pair'] is None
    assert actual['radius_90pct'] == 18
    assert actual['insufficient_calibration'] is None
    for name, value in actual.items():
        print(f'{name} = {value}')


if __name__ == '__main__':
    demo()
