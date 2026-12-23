import json,sys,glob,re
S=sys.argv[1]
Q={q['query']:q for q in json.load(open(sys.argv[3] if len(sys.argv)>3 else 'content/brightwell/tuning-two-document-questions.json'))['questions']}
for run in sys.argv[2].split(','):
  f=glob.glob(f'{S}/{run}/**/live-summary*.json',recursive=True)[0]
  d=json.load(open(f)); R={r['questionId']:r for r in d['results']}
  log=open(f'{S}/{run}/trace.txt').read()
  T={};C={}
  for l in log.split('\n'):
    i=l.find('TRACE {')
    if i>=0:
      t=json.loads(l[i+6:]);T[t['question']]=t
    i=l.find('COVERRAW {')
    if i>=0:
      t=json.loads(l[i+9:]);C[t['question']]=t['raw']
  p=sum(r['status']=='pass' for r in R.values())
  print('=====',run,p,len(R),'covers',sum(bool(t['covers']) for t in T.values()),'additions',sum(bool(t.get('additions')) for t in T.values()),'dirty',d['harnessDirty'],d['pipelineVersion'],d['latency']['p50Ms'],'citesOther',sum(any(c not in Q_['expected_document_ids'] for c in R[Q_['id']]['citedDocumentIds']) for Q_ in Q.values()))
  for q in Q.values():
    r=R[q['id']];t=T.get(q['query'],{})
    if r['status']!='pass':
      print('\n##',q['id'],q['query'][:400],'\n ',r['detail'],'| missing',r.get('missingFacts'),'| recall',r['liveRecall'],r['answerType'])
      print('  gold',q['expected_document_ids'],'multi',t.get('multi'),'covers',t.get('covers'),'reason',t.get('refusalReason'),'err',t.get('coverError'))
      print('  searches',t.get('searches'))
      print('  RAW',repr(t.get('rawFinal')));
      if t.get('beforeCover')!=t.get('rawFinal'): print('  BEFORE',repr(t.get('beforeCover')))
      print('  COVERRAW',repr(C.get(q['query'])),'| add',repr(t.get('additions')),'kept',t.get('candidateKept'))
