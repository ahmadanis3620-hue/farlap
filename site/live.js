/*
 * Shows a Safety link. The secret is read from the part of the address after
 * "#". Browsers never send that part to a web server, so it stays out of logs.
 */
(function () {
  'use strict';
  var REFRESH_MS = 20000;
  /** No news for this long gets a warning. The phone sends an update every 15 seconds. */
  var LATE_MIN = 3;
  var SPORTS = {
    run: 'running', trail_run: 'trail running', walk: 'walking', hike: 'hiking', ride: 'cycling', gravel_ride: 'gravel riding',
    mountain_ride: 'mountain biking', ebike: 'riding an e-bike', swim: 'swimming', row: 'rowing', ski: 'skiing', skate: 'skating',
  };
  /** One exact version. The browser refuses the files if their contents ever change. */
  var MAPLIBRE = 'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl';
  var MAPLIBRE_JS = 'sha384-5+cfbwT0iiub6VsQAdn6yz16nr6sDiQoHx6tm4O8OVYXHYOxcffFmCJBL0dgdvGp';
  var MAPLIBRE_CSS = 'sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK';
  var config = window.FARLAP || {};
  var el = function (id) { return document.getElementById(id); };
  var page = document.querySelector('.live');
  var token = '';
  /** The last good answer. Kept, so a lost connection does not wipe the last known position. */
  var last = null;
  /** True while the latest attempt to update failed. */
  var stuck = false;
  var map = null;
  /** What the map draws, in the format it wants. */
  var track = null;
  var follow = true;
  var timer = 0;
  var asked = 0;

  function show(state, title, detail, note) {
    page.dataset.state = state;
    if (el('title').textContent !== title) el('title').textContent = title;
    el('detail').textContent = detail;
    el('note').textContent = note || '';
    el('late').hidden = true;
    el('actions').hidden = state !== 'active';
  }

  function ago(ms) {
    var min = Math.floor(ms / 60000);
    if (min < 1) return 'less than a minute ago';
    if (min < 60) return min + (min === 1 ? ' minute ago' : ' minutes ago');
    var h = Math.floor(min / 60);
    return h + (h === 1 ? ' hour ' : ' hours ') + (min % 60) + ' min ago';
  }

  function render() {
    if (!last) return;
    var points = last.points;
    if (!points.length) {
      show('waiting', last.name + ' has turned on a Safety link', 'No position has arrived yet. It appears here when the phone sends one.', 'This page checks every 20 seconds.');
      return;
    }
    var seen = Date.parse(last.updated_at);
    show('active', last.name + ' is out ' + (SPORTS[last.sport] || 'on an activity'),
      'Last position ' + ago(Date.now() - seen) + ', at ' + new Date(seen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.',
      'This page checks every 20 seconds. It is not an emergency service.');
    var minutes = Math.floor((Date.now() - seen) / 60000);
    if (stuck) {
      el('late').textContent = 'This page cannot get updates right now. Check your own connection. It keeps trying.';
      el('late').hidden = false;
    } else if (minutes >= LATE_MIN) {
      el('late').textContent = 'Nothing new for ' + minutes + ' minutes. Often this only means there is no signal there. If you are worried, call them.';
      el('late').hidden = false;
    }
    var end = points[points.length - 1];
    el('open').href = 'https://www.openstreetmap.org/?mlat=' + end[0] + '&mlon=' + end[1] + '#map=16/' + end[0] + '/' + end[1];
    draw(points);
  }

  /**
   * Fetches the map software only once there is something to draw. The words and
   * the position never wait for it, and still work if it cannot be loaded.
   */
  var asking = false;
  function fetchMapSoftware() {
    if (asking) return;
    asking = true;
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = MAPLIBRE + '.css';
    css.integrity = MAPLIBRE_CSS;
    css.crossOrigin = 'anonymous';
    var js = document.createElement('script');
    js.src = MAPLIBRE + '.js';
    js.integrity = MAPLIBRE_JS;
    js.crossOrigin = 'anonymous';
    js.onload = render;
    // Try again with the next update.
    js.onerror = function () { asking = false; };
    document.head.append(css, js);
  }

  function draw(points) {
    if (!window.maplibregl) { fetchMapSoftware(); return; }
    var line = points.map(function (p) { return [p[1], p[0]]; });
    var end = line[line.length - 1];
    track = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: end } }]
        .concat(line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : []),
    };
    if (!map) {
      map = createMap(end);
      if (!map) return;
    } else if (follow) map.easeTo({ center: end });
    var source = map.getSource('track');
    if (source) source.setData(track);
  }

  function createMap(centre) {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var colour = dark ? '#D3A6F0' : '#5B2A78';
    var m;
    try {
      m = new window.maplibregl.Map({
        container: 'map', center: centre, zoom: 14, attributionControl: { compact: true },
        style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'positron'),
      });
    } catch (e) {
      // No WebGL, for example. The text and buttons still work.
      return null;
    }
    m.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('load', function () {
      m.addSource('track', { type: 'geojson', data: track });
      m.addLayer({ id: 'line', type: 'line', source: 'track', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': colour, 'line-width': 5 } });
      m.addLayer({ id: 'dot', type: 'circle', source: 'track', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 9, 'circle-color': dark ? '#4FD6B0' : '#0B7A62', 'circle-stroke-width': 3, 'circle-stroke-color': '#FFFFFF' } });
    });
    // Once the viewer moves the map, stop pulling it back.
    m.on('dragstart', function () { follow = false; el('centre').hidden = false; });
    return m;
  }

  function load() {
    clearTimeout(timer);
    var mine = ++asked;
    fetch(config.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/safety_view', {
      method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { apikey: config.supabaseKey, 'content-type': 'application/json' },
      body: JSON.stringify({ p_token: token }),
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (answer) {
      if (mine !== asked) return;
      if (answer) {
        last = answer;
        stuck = false;
        render();
        next();
      } else if (last) {
        // It worked a moment ago, so it ended. The positions go from this page too.
        var name = last.name;
        last = null;
        show('ended', 'This Safety link has ended', name + ' turned it off, or its time ran out. The positions can no longer be opened.');
      } else {
        show('wrong', 'This link is not active', 'It has ended, or the address is not complete. Ask the person who sent it for a new link.');
      }
    }).catch(function () {
      if (mine !== asked) return;
      stuck = true;
      if (last) render();
      else show('offline', 'This page cannot load the link', 'Check your connection. It tries again by itself.');
      next();
    });
  }

  function next() {
    clearTimeout(timer);
    // A page in the background waits until someone looks at it again.
    if (!document.hidden) timer = setTimeout(load, REFRESH_MS);
  }

  function begin() {
    asked++;
    clearTimeout(timer);
    last = null;
    stuck = false;
    token = location.hash.slice(1);
    if (!/^https:\/\//.test(config.supabaseUrl || '')) {
      show('wrong', 'This page is not set up yet', 'The owner of this website still has to fill in config.js.');
    } else if (!/^[0-9a-f]{64}$/.test(token)) {
      show('wrong', 'This link is not complete', 'Part of the address is missing. Copy the whole link, or ask for a new one.');
    } else {
      show('loading', 'Looking for this link', 'One moment.');
      load();
    }
  }

  el('centre').addEventListener('click', function () {
    follow = true;
    el('centre').hidden = true;
    if (map && last) { var p = last.points[last.points.length - 1]; map.easeTo({ center: [p[1], p[0]], zoom: 15 }); }
  });
  el('copy').addEventListener('click', function () {
    if (!last) return;
    var p = last.points[last.points.length - 1];
    var text = p[0] + ', ' + p[1];
    var done = function (label) { el('copy').textContent = label; setTimeout(function () { el('copy').textContent = 'Copy position'; }, 2500); };
    if (!navigator.clipboard) { done(text); return; }
    navigator.clipboard.writeText(text).then(function () { done('Copied'); }, function () { done(text); });
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && page.dataset.state !== 'ended' && page.dataset.state !== 'wrong') load(); });
  window.addEventListener('hashchange', begin);
  // Keeps "3 minutes ago" true between updates.
  setInterval(render, 30000);
  begin();
})();
