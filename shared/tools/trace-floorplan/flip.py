# Image rows go down, world y goes up (north): mirror the rows so the plan reads the right way round.
import json, sys
m=json.load(open(sys.argv[1])); W,H=m['width'],m['height']
rows=[m['cells'][y*W:(y+1)*W] for y in range(H)]
m['cells']=[v for r in reversed(rows) for v in r]
for r in m['rooms']: r['cells']=[[x,H-1-y] for x,y in r['cells']]
m['exits']=[[x,H-1-y] for x,y in m['exits']]
for d in m['docks']: d['y']=round(H*m['cellSize']-d['y'],3)
json.dump(m,open(sys.argv[1],'w'),separators=(',',':'))
