"""Seconds since a workflow was queued at which each step started and ended, and how long it took.

  npx wrangler workflows instances describe useful-brain-ingestion-staging <id> --step-output=false > <file>
  python3 step-times.py <file>...
"""

import re,sys
from datetime import datetime as D
f=lambda s:D.strptime(s.strip(),"%m/%d/%Y, %I:%M:%S %p")
for p in sys.argv[1:]:
    t=open(p).read(); q=f(re.search(r"Queued:\s+(.*)",t)[1]); print("\n==",p.split("/")[-1][:11],"queued",q.time())
    for b in re.split(r"\n  Name:\s+",t)[1:]:
        n=b.split("\n")[0]; s=re.search(r"Start:\s+(.*)",b); e=re.search(r"End:\s+(.*)",b)
        if not s: print("  ?",n);continue
        a=(f(s[1])-q).seconds; z=(f(e[1])-q).seconds if e else None
        print(f"  {a:5} {z if z is not None else '':>5} {(z-a) if z is not None else '':>4}  {n}")
