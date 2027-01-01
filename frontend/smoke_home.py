from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
from pathlib import Path
from collections import Counter
import base64, json, time
payload = base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 3600}).encode()).decode().rstrip("=")
token = "fixture." + payload + ".demo"
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",headless=True)
 for case in ['fresh','warm','retry','signedout','expired']:
  page=b.new_page(service_workers="block")
  page.set_default_timeout(11000)
  if case=="warm":page.set_viewport_size({"width":375,"height":812})
  if case!='signedout':page.add_init_script("""sessionStorage.setItem("echomood_session",JSON.stringify({username:"demo",token:"%s"}))""" % token)
  seen=Counter()
  held=[]
  song=dict(track_name="Demo track",artist_name="Demo",video_id="abcdefghijk")
  def route(r):
   u=urlsplit(r.request.url)
   if u.hostname=="echomood-app.vercel.app":
    f=Path("frontend/dist")/(u.path.strip("/") or "index.html")
    if 'index-' in u.path and u.path.endswith('.js') and case=='fresh':
     held.append((r,f))
     return
    return r.fulfill(path=f) if f.is_file() else r.abort()
   if u.hostname!="sumukh25-echomood-api.hf.space":return r.abort()
   h={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,content-type,cache-control,pragma","Access-Control-Allow-Methods":"GET,POST,OPTIONS"}
   data={}
   if r.request.method=="GET":
    k=u.path
    seen[k]+=1
    if k=="/api/profile":
     assert r.request.headers.get('authorization')=='Bearer ' + token
     if case=="expired" or (case=="retry" and seen[k]==1):return r.fulfill(status=401 if case=="expired" else 500,json={},headers=h)
     data={"preferences":{"languages":["Kannada"]},"feed":{"partial":case!="warm","songs":[song],"shelves":{"Kannada picks":[0]}}}
    if k=="/api/library/home":data={"songs":[song],"shelves":{"Kannada Top Hits":[0]}}
    if k=="/api/playlists/all":data=[]
   return r.fulfill(json=data,headers=h)
  page.route("**/*",route)
  page.goto("https://echomood-app.vercel.app",wait_until="commit")
  if case=='fresh':
   for _ in range(100):
    page.wait_for_timeout(50)
    if held and seen["/api/library/home"]:break
   assert held and seen["/api/library/home"],seen
   for r,f in held:r.fulfill(path=f)
  page.wait_for_load_state("domcontentloaded")
  if case in ("signedout","expired"):
   page.wait_for_timeout(1200)
   assert not page.evaluate("sessionStorage.getItem('echomood_session')")
   assert not seen["/api/listening/daily"]
   if case=="signedout":assert not seen["/api/profile"]
  else:
   page.locator(".quick-play strong").first.wait_for()
   if case=="warm":
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "mobile overflow"
    assert page.get_by_text("20 min focus",exact=True).first.is_visible()
   page.wait_for_timeout(400)
   assert seen["/api/profile"]==(2 if case=="retry" else 1),seen
   assert seen["/api/library/home"]==(0 if case=="warm" else 1),seen
   assert seen["/api/listening/daily"]==seen["/api/music/releases"]==1,seen
   assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('/SearchPage-'))")
   next(button for button in page.get_by_text("Search",exact=True).all() if button.is_visible()).click()
   page.wait_for_function("performance.getEntriesByType('resource').some(r=>r.name.includes('/SearchPage-'))")
  print(case,"passed",flush=True)
  page.close()
 b.close()
