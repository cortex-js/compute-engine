"""Independent decimal fixtures for decimal-kernels.mjs (mpmath)."""
import json
import random
import sys

import mpmath as mp

p = int(sys.argv[1])
mp.mp.dps = p + 100
rng = random.Random(1701 + p)
inputs = [
    str(i % 3 + 1) + "." + "".join(str(rng.randrange(10)) for _ in range(p - 2))
    + str(rng.randrange(1, 10))
    for i in range(8)
]


def rounded(y):
    exponent = int(mp.floor(mp.log10(abs(y)))) + 1 - p
    integer = mp.nint(y * mp.power(10, -exponent))
    return mp.nstr(integer, p + 1) + "e" + str(exponent)


ops = ["sqrt", "ln"]
if "--ln" in sys.argv:
    ops = ["ln"]
elif p <= 5000:
    ops.extend(["exp", "sin", "cos", "atan"])
expected = {
    op: [rounded(getattr(mp, op)(mp.mpf(x))) for x in inputs] for op in ops
}
print(json.dumps(dict(inputs=inputs, expected=expected, version=mp.__version__)))
