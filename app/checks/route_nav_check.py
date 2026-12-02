# Local check (R4-8): Forecast <-> Ledger with randomised API delays, then Back/Forward; prints the heading per route and any console or page errors. Needs python playwright and /usr/bin/google-chrome. Not run by npm test.
import subprocess, time, os, sys, tempfile, json
from playwright.sync_api import sync_playwright
d=tempfile.mkdtemp(); env=dict(os.environ, PORT='4417', DATA_DIR=d, PYTHIA_DB=d+'/t.db')
srv=subprocess.Popen(['node','--no-warnings','server.js'],cwd='/home/claude/pythia/app',env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(2.5); errs=[]
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox']); pg=b.new_page()
    pg.on('pageerror',lambda e:errs.append('pageerror: '+str(e))); pg.on('console',lambda m: errs.append('console.'+m.type+': '+m.text) if m.type=='error' else None)
    # slow the API so calculations are still settling when we navigate
    import random
    def slow(r):
      time.sleep(random.choice([0,0.05,0.3,0.6])); r.continue_()
    pg.route('**/api/**',slow)
    pg.goto('http://localhost:4417/#/forecast'); pg.wait_for_timeout(1500)
    for i in range(14):
      try:
        if pg.locator('#fg').count(): pg.locator('#fg').click(timeout=500)
        if pg.locator('#fe').count(): pg.locator('#fe').click(timeout=500)
      except Exception as e: pass
      pg.evaluate("location.hash='#/ledger'"); pg.wait_for_timeout(120*i)
      pg.go_back(); pg.wait_for_timeout(100); pg.go_forward(); pg.wait_for_timeout(600)
      pg.wait_for_timeout(1500)
      h=pg.locator('#page h1').first.inner_text() if pg.locator('#page h1').count() else '(none)'
      print(i,pg.evaluate('location.hash'),'|',h[:50])
      pg.evaluate("location.hash='#/forecast'"); pg.wait_for_timeout(300)
    b.close()
finally: srv.terminate()
print('ERRORS',json.dumps(errs,indent=1)[:1500])
