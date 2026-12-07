# Adds the visual stair flights to the traced map (world meters, after flip.py).
# Positions come from the obstacle blocks in step3.py (image cell coordinates).
import json, sys
m=json.load(open(sys.argv[1])); H=m['height']; cs=m['cellSize']
w=lambda cx,cy:[round(cx*cs,3),round((H-cy)*cs,3)]
m['stairs']=[
  # wooden seating stair in the atrium, cells x 34..56, y 35..55, rising towards the north
  dict(id='seating',kind='seating',from_=w(45.5,56),to=w(45.5,35),width=round(23*cs,3),z0=0,z1=3.6),
  # stair down to level -1 along the diagonal corridor
  dict(id='down',kind='stair',from_=w(76.9,41.2),to=w(48.7,61.9),width=2.4,z0=0,z1=-3.6),
]
for s in m['stairs']: s['from']=s.pop('from_')
json.dump(m,open(sys.argv[1],'w'),separators=(',',':'))
