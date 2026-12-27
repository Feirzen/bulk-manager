// Coach: the goal card at the top of Home.
//
// He picks what he's training for (gain weight, lose fat, get stronger, build
// muscle, run a race, or just stay fit) and the card turns his own logs into
// this week's plan for that goal. Calories stay a feature on the Nutrition tab;
// they only show up here when the goal is about bodyweight, and even then the
// number comes from the weight trend, never from logged food.
//
// The goal is saved to data/goal.json through the same GitHub key the workout
// page uses, so every device sees it. With no key it stays on this device.
// Reads only; nothing here touches the workout, health or nutrition files.

const COACH = (() => {
  const LS = 'bm.goal';
  const GOALS = {
    gain:     { name: 'Gain weight',  short: 'gaining weight',  icon: '↗' },
    lose:     { name: 'Lose fat',     short: 'losing fat',      icon: '↘' },
    strength: { name: 'Get stronger', short: 'getting stronger', icon: '▲' },
    muscle:   { name: 'Build muscle', short: 'building muscle', icon: '◆' },
    race:     { name: 'Run a race',   short: 'race prep',       icon: '➜' },
    general:  { name: 'Stay fit',     short: 'staying fit',     icon: '●' }
  };
  const RACES = { '5k': ['5K', 3.1, 8], '10k': ['10K', 6.2, 10], half: ['Half marathon', 13.1, 12], full: ['Marathon', 26.2, 16] };
  const DAYN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const e = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const lsGet = () => { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (x) { return null; } };
  const lsSet = g => { try { localStorage.setItem(LS, JSON.stringify(g)); } catch (x) {} };
  const r1 = n => Math.round(n * 10) / 10;
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
  const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); };
  const e1rm = s => (s.weight_lb > 0 && s.reps > 0 && s.reps <= 12) ? s.weight_lb * (1 + s.reps / 30) : 0;   // Epley, trusted up to ~12 reps

  // ---------- data ----------
  async function gather() {
    const now = new Date();
    const months = [0, 1, 2, 3, 4, 5].map(i => monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
    const days = recentDates(28);
    const [goalRepo, config, prog, meas, logs, health] = await Promise.all([
      load('data/goal.json'),
      load('config.json', {}),
      load('data/workouts/program.json', {}),
      load('data/body/measurements.json', { weights: [] }),
      Promise.all(months.map(m => load(`data/workouts/log-${m}.json`, { sessions: [] }))),
      Promise.all(days.map(d => load(`data/health/${d}.json`)))
    ]);
    const local = lsGet();
    const goal = [goalRepo, local].filter(g => g && GOALS[g.type])
      .sort((a, b) => String(b.set_at || '').localeCompare(String(a.set_at || '')))[0] || null;

    const sessions = logs.flatMap(l => l.sessions || [])
      .filter(s => s.feel !== 'skipped' && (s.exercises || []).length)
      .sort((a, b) => a.date.localeCompare(b.date));
    const hs = health.filter(Boolean);
    const byDate = {};
    hs.filter(h => h.body_mass_lb > 0).forEach(h => byDate[h.date] = h.body_mass_lb);
    (meas.weights || []).filter(w => w.lb > 0 && w.date >= ago(27)).forEach(w => byDate[w.date] = w.lb);
    const weights = Object.keys(byDate).sort().map(d => ({ d, lb: byDate[d] }));
    const allW = (meas.weights || []).filter(w => w.lb > 0).map(w => ({ d: w.date, lb: w.lb })).concat(weights)
      .sort((a, b) => a.d.localeCompare(b.d));
    const lastW = allW.length ? allW[allW.length - 1] : null;
    const bw = lastW ? lastW.lb : ((config.profile || {}).starting_weight_lb || 170);
    const steps = hs.filter(h => h.steps > 0 && h.date >= ago(6)).map(h => h.steps);

    const lifts = [...new Set([].concat(
      (prog.sessions || []).flatMap(s => (s.exercises || []).map(x => x.name)),
      sessions.flatMap(s => s.exercises.map(x => x.name))
    ).filter(Boolean))].sort();

    return {
      goal, config, prog, sessions, weights, bw, lastW, lifts,
      liftDays: ((config.schedule || {}).lift) || ['Mon', 'Wed', 'Fri'],
      avgSteps: steps.length ? Math.round(steps.reduce((a, b) => a + b, 0) / steps.length) : null,
      stepDays: steps.length
    };
  }

  // Weekly rate from a straight-line fit, only when the readings span a week.
  function weightRate(w) {
    if (w.length < 2) return null;
    const span = daysBetween(w[0].d, w[w.length - 1].d);
    if (span < 7) return null;
    const xs = w.map(p => daysBetween(w[0].d, p.d)), ys = w.map(p => p.lb);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, den = 0;
    xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
    return den ? (num / den) * 7 : null;
  }

  function training(D) {
    const last = D.sessions.length ? D.sessions[D.sessions.length - 1].date : null;
    const in14 = D.sessions.filter(s => s.date >= ago(13)).length;
    const planned14 = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - i); return DAYN[d.getDay()]; })
      .filter(n => D.liftDays.includes(n)).length;
    return { last, since: last ? daysBetween(last, isoDate(new Date())) : null, in14, planned14 };
  }

  // Hard sets per week: sets logged at RPE 7 or higher, or with no RPE written down.
  function hardSets(D, from, to) {
    return D.sessions.filter(s => s.date >= from && s.date <= to)
      .reduce((a, s) => a + s.exercises.reduce((b, x) => b + (x.sets || []).filter(st => st.reps > 0 && (st.rpe == null || st.rpe >= 7)).length, 0), 0);
  }

  function liftBest(D, name) {
    const pts = [];
    D.sessions.forEach(s => s.exercises.filter(x => x.name === name).forEach(x => {
      const best = Math.max(0, ...(x.sets || []).map(e1rm));
      if (best) pts.push({ d: s.date, v: best });
    }));
    return pts;
  }

  // ---------- the plan ----------
  // Each goal returns: where you stand (from his data) and this week (3 moves).
  // Numbers come from current sports-science consensus; sources are in "Why".
  function plan(D) {
    const g = D.goal, kg = D.bw / 2.2046, T = training(D);
    const protein = (lo, hi) => `${Math.round(kg * lo / 5) * 5}–${Math.round(kg * hi / 5) * 5} g protein a day`;
    const rate = weightRate(D.weights);
    const nW = D.weights.length;
    const stand = [], week = [];
    let why = '';

    const trainLine = T.last == null ? 'No lifts logged yet.'
      : T.since > 13 ? `Last lift logged ${prettyDate(T.last)}, ${T.since} days ago.`
      : `<b>${T.in14} of ${T.planned14}</b> planned lift days done in the last two weeks.`;
    const backToIt = T.since == null || T.since > 13;
    const liftMove = backToIt
      ? `Get one lift in this week, any of your ${e(D.liftDays.join(', '))} days. Showing up beats a perfect plan.`
      : `Keep your ${e(D.liftDays.join(', '))} lift days.`;
    const weighMove = 'Weigh in two mornings this week, after the bathroom, before food.';
    const rateTxt = rate == null ? (nW ? `${nW === 1 ? 'One weigh-in' : nW + ' weigh-ins'} in 4 weeks, not enough for a trend yet.` : 'No weigh-ins in the last 4 weeks, so no trend yet.')
      : `Trend: <b>${rate >= 0 ? '+' : ''}${r1(rate)} lb a week</b> over ${nW} weigh-ins.`;
    const toTarget = g.target_lb ? (() => {
      const left = r1(g.target_lb - D.bw);
      const wks = g.by ? Math.max(1, Math.round(daysBetween(isoDate(new Date()), g.by) / 7)) : null;
      const from = D.lastW ? ` from your last weigh-in (${D.lastW.lb} lb, ${prettyDate(D.lastW.d)})` : '';
      return `${Math.abs(left)} lb to go${from}${wks ? `, ${wks} weeks left (${r1(Math.abs(left) / wks)} lb a week)` : ''}.`;
    })() : '';

    if (g.type === 'gain' || g.type === 'lose') {
      const up = g.type === 'gain';
      const lo = r1(D.bw * (up ? 0.0025 : 0.005)), hi = r1(D.bw * (up ? 0.005 : 0.01));
      stand.push(rateTxt);
      if (toTarget) stand.push(toTarget);
      stand.push(trainLine);
      let pace;
      if (rate == null) pace = weighMove;
      else if (up ? rate < 0 : rate > 0) pace = up ? `Weight is drifting down, not up. Add a snack or a bigger portion at one meal, about 250 to 300 calories.` : `Weight is going up, not down. Trim one snack or portion, about 250 to 300 calories.`;
      else if (up ? rate < lo : rate > -lo) pace = up ? `Under pace (aim ${lo}–${hi} lb a week). Add a snack or a bigger portion at one meal, about 250 calories.` : `Slower than planned (aim ${lo}–${hi} lb a week). Trim one snack or portion, about 250 calories.`;
      else if (up ? rate > hi : rate < -hi) pace = up ? `Gaining faster than ${hi} lb a week, so more of it is fat. Pull back one snack.` : `Losing faster than ${hi} lb a week, which costs muscle. Add a little food back.`;
      else pace = `On pace (${lo}–${hi} lb a week). Change nothing.`;
      week.push(pace);
      week.push(`${protein(up ? 1.6 : 2.0, up ? 2.2 : 2.4)}, spread over 3 to 4 meals.`);
      week.push(liftMove + (up ? '' : ' Lifting is what keeps the muscle while the weight comes off.'));
      why = up
        ? 'A lean gain runs about 0.25 to 0.5% of bodyweight a week; faster mostly adds fat (Iraki 2019). Protein benefits level off around 1.6 g/kg, with 2.2 as a safe top (Morton 2018). The food change is set by your weight trend, not by logging meals.'
        : 'Losing 0.5 to 1% of bodyweight a week keeps the most muscle (Helms 2014). Protein runs higher in a deficit, about 2.0 to 2.4 g/kg, and lifting through the cut is what protects muscle.';
    } else if (g.type === 'strength') {
      const pts = g.lift ? liftBest(D, g.lift) : [];
      if (!g.lift) stand.push('Pick a lift to track with Change.');
      else if (!pts.length) stand.push(`No logged sets of <b>${e(g.lift)}</b> yet.`);
      else {
        const now = pts.filter(p => p.d >= ago(27)), best = Math.max(...pts.map(p => p.v)), recent = now.length ? Math.max(...now.map(p => p.v)) : null;
        stand.push(`${e(g.lift)}: best estimated 1-rep max <b>${Math.round(best)} lb</b>${recent == null ? ` (last done ${prettyDate(pts[pts.length - 1].d)})` : recent < best ? `, ${Math.round(recent)} lb lately` : ', set recently'}.`);
        if (g.target_lb) stand.push(`${Math.max(0, Math.round(g.target_lb - best))} lb to your ${Math.round(g.target_lb)} lb goal.`);
      }
      stand.push(trainLine);
      week.push(g.lift ? `Train ${e(g.lift)} twice this week: a heavy day of 3 to 5 sets of 3 to 6 reps, and a lighter day of 8 to 10 reps.` : 'Pick one main lift and train it twice a week.');
      week.push('When every set hits the top of the rep range with a rep or two left in the tank, add the smallest weight jump next time.');
      week.push(backToIt ? liftMove : `Rest 2 to 3 minutes between heavy sets. ${protein(1.6, 2.2)}.`);
      why = 'Heavy sets of about 1 to 6 reps build max strength best, while lighter work adds muscle that strength grows from (Schoenfeld 2021). Training a lift twice a week beats once for most people (Grgic 2018). The 1-rep max here is an Epley estimate from your logged sets.';
    } else if (g.type === 'muscle') {
      const wk = hardSets(D, ago(6), isoDate(new Date())), prev = hardSets(D, ago(13), ago(7));
      stand.push(`<b>${wk}</b> hard sets this past week${prev ? `, ${prev} the week before` : ''}.`);
      stand.push(trainLine);
      week.push('Aim for about 10 hard sets per muscle group each week, split over 2 days.');
      week.push('Hard means ending each set 1 to 3 reps short of failure. Any rep range from about 6 to 30 works.');
      week.push(backToIt ? liftMove : `Add a rep or a little weight to one lift each session. ${protein(1.6, 2.2)}.`);
      why = 'Muscle growth tracks weekly hard sets, with about 10 or more per muscle doing better than fewer (Schoenfeld 2017). Loads from about 30 to 85% of max grow muscle about equally when sets are taken close to failure (Schoenfeld 2017, Refalo 2023).';
    } else if (g.type === 'race') {
      const R = RACES[g.race] || RACES['5k'];
      const wks = g.by ? Math.round(daysBetween(isoDate(new Date()), g.by) / 7) : null;
      const runs = D.sessions.filter(s => s.date >= ago(27)).flatMap(s => s.cardio || []).filter(c => /run|jog|tread/i.test(c.name || ''));
      const mi = runs.reduce((a, c) => a + (c.distance_mi || 0), 0);
      stand.push(wks == null ? `${R[0]}, no race date yet.` : wks < 0 ? `${R[0]} date has passed. Set a new one with Change.` : `<b>${R[0]}</b> in ${wks} ${wks === 1 ? 'week' : 'weeks'}${wks < R[2] ? ` (a typical plan runs ${R[2]})` : ''}.`);
      stand.push(runs.length ? `${runs.length} ${runs.length === 1 ? 'run' : 'runs'} logged in 4 weeks, ${r1(mi)} miles.` : 'No runs logged in the last 4 weeks.');
      if (D.avgSteps) stand.push(`${D.avgSteps.toLocaleString()} steps a day this past week.`);
      const taper = wks != null && wks >= 0 && wks <= (R[1] > 10 ? 2 : 1);
      week.push(taper ? 'Taper: cut running about in half this week, keep a few short faster strides.' : `Run 3 times: two easy runs at a pace you could talk at, and one ${wks != null && wks <= R[2] / 2 ? 'longer run' : 'easy longer run'}.`);
      week.push(taper ? 'Sleep, eat normally, and do nothing new before race day.' : 'Keep about 80% of your running easy. Add distance slowly, no big jumps from one week to the next.');
      week.push(backToIt ? 'Keep one short lift a week for legs and core. It lowers injury risk.' : 'Keep two lift days a week, with leg work at least two days before your long run.');
      why = 'Most endurance gains come from easy volume with a little hard work, about 80/20 (Seiler 2010). Big week-to-week jumps in distance raise injury risk (Nielsen 2014), and strength training cuts running injuries and improves economy (Lauersen 2014, Blagrove 2018).';
    } else {
      stand.push(trainLine);
      if (D.avgSteps) stand.push(`<b>${D.avgSteps.toLocaleString()}</b> steps a day this past week.`);
      week.push('Get 150 minutes of brisk movement this week. Walks count.');
      week.push(backToIt ? liftMove : `Lift 2 or 3 times: your ${e(D.liftDays.join(', '))} days.`);
      week.push(!D.avgSteps ? 'Walk 20 to 30 minutes on the days you don\u2019t lift.' : D.avgSteps < 8000 ? 'Add one 15 minute walk a day to get closer to 8,000 steps.' : 'Keep your daily steps around where they are, 8,000 or more.');
      why = 'The WHO guideline is 150 to 300 minutes of moderate activity a week plus strength work on 2 or more days (Bull 2020). Health benefits from steps level off around 8,000 to 10,000 a day for adults under 60 (Paluch 2022).';
    }
    return { stand, week, why };
  }

  // ---------- view ----------
  function pickerHTML(D, g) {
    g = g || {};
    const chips = Object.entries(GOALS).map(([k, v]) =>
      `<button type="button" class="cg-chip${g.type === k ? ' on' : ''}" data-goal="${k}"><span>${v.icon}</span>${e(v.name)}</button>`).join('');
    const lifts = D.lifts.map(n => `<option${g.lift === n ? ' selected' : ''}>${e(n)}</option>`).join('');
    const races = Object.entries(RACES).map(([k, v]) => `<option value="${k}"${g.race === k ? ' selected' : ''}>${v[0]}</option>`).join('');
    return `<div class="cg-chips">${chips}</div>
      <div class="cg-fields" data-for="gain lose"><label>Goal weight <input type="number" inputmode="decimal" id="cgW" placeholder="${Math.round(D.bw)}" value="${g.target_lb && /gain|lose/.test(g.type) ? e(g.target_lb) : ''}"> lb</label></div>
      <div class="cg-fields" data-for="strength"><label>Lift <select id="cgL">${lifts}</select></label><label>Goal 1-rep max <input type="number" inputmode="decimal" id="cgS" value="${g.target_lb && g.type === 'strength' ? e(g.target_lb) : ''}"> lb</label></div>
      <div class="cg-fields" data-for="race"><label>Race <select id="cgR">${races}</select></label></div>
      <div class="cg-fields" data-for="gain lose strength race"><label>By <input type="date" id="cgD" value="${e(g.by || '')}"></label><small>Optional, except for a race.</small></div>
      <div class="cg-acts"><button type="button" class="go" id="cgSave">Save goal</button>${D.goal ? '<button type="button" class="cg-x" id="cgCancel">Cancel</button>' : ''}</div>
      <div class="cg-msg" id="cgMsg"></div>`;
  }

  function cardHTML(D) {
    const g = D.goal, G = GOALS[g.type], P = plan(D);
    const sub = g.type === 'race' ? (RACES[g.race] || RACES['5k'])[0] + (g.by ? ' · ' + prettyDate(g.by) : '')
      : g.type === 'strength' ? [g.lift, g.target_lb ? g.target_lb + ' lb' : ''].filter(Boolean).join(' · ')
      : g.target_lb ? g.target_lb + ' lb' + (g.by ? ' by ' + prettyDate(g.by) : '') : '';
    return `<div class="cg-head"><div><span class="eyebrow">Your goal</span><b class="cg-name"><span class="cg-ic">${G.icon}</span>${e(G.name)}</b>${sub ? `<small>${e(sub)}</small>` : ''}</div>
        <button type="button" class="cg-x" id="cgEdit">Change</button></div>
      <div class="cg-sec"><span class="eyebrow">Where you stand</span><ul>${P.stand.map(s => `<li>${s}</li>`).join('')}</ul></div>
      <div class="cg-sec"><span class="eyebrow">This week</span><ol>${P.week.map(s => `<li>${s}</li>`).join('')}</ol></div>
      <details class="cg-why"><summary>Why these numbers</summary><p>${e(P.why)}</p></details>`;
  }

  async function mount(el) {
    let D;
    try { D = await gather(); } catch (x) { el.hidden = true; return; }
    const show = editing => {
      el.classList.toggle('cg-edit', editing || !D.goal);
      el.innerHTML = (editing || !D.goal)
        ? `<span class="eyebrow">${D.goal ? 'Change your goal' : 'What are you training for?'}</span><p class="cg-lead">Pick one and Home turns your logs into this week's plan for it.</p>${pickerHTML(D, D.goal)}`
        : cardHTML(D);
      el.hidden = false;
      wire(editing || !D.goal);
    };
    const wire = editing => {
      if (!editing) { el.querySelector('#cgEdit').onclick = () => show(true); return; }
      let type = (D.goal || {}).type || null;
      const paint = () => {
        el.querySelectorAll('.cg-chip').forEach(b => b.classList.toggle('on', b.dataset.goal === type));
        el.querySelectorAll('.cg-fields').forEach(f => f.hidden = !type || !f.dataset.for.split(' ').includes(type));
        el.querySelector('#cgSave').disabled = !type;
      };
      el.querySelectorAll('.cg-chip').forEach(b => b.onclick = () => { type = b.dataset.goal; paint(); });
      paint();
      const cancel = el.querySelector('#cgCancel');
      if (cancel) cancel.onclick = () => show(false);
      el.querySelector('#cgSave').onclick = async () => {
        const msg = el.querySelector('#cgMsg'), num = id => { const v = parseFloat(el.querySelector(id).value); return v > 0 ? v : null; };
        const goal = { type, set_at: new Date().toISOString() };
        const by = el.querySelector('#cgD').value;
        if (type === 'gain' || type === 'lose') { goal.target_lb = num('#cgW'); if (by) goal.by = by; }
        if (type === 'strength') { goal.lift = el.querySelector('#cgL').value || null; goal.target_lb = num('#cgS'); if (by) goal.by = by; }
        if (type === 'race') { goal.race = el.querySelector('#cgR').value; if (!by) { msg.textContent = 'Add the race date.'; return; } goal.by = by; }
        Object.keys(goal).forEach(k => goal[k] == null && delete goal[k]);
        lsSet(goal);
        D.goal = goal;
        if (window.GH && GH.hasToken()) {
          msg.textContent = 'Saving…';
          try { await GH.commit('Goal: ' + GOALS[type].name, [], () => ({ 'data/goal.json': goal })); }
          catch (x) { show(false); const m = document.createElement('p'); m.className = 'cg-msg'; m.textContent = 'Saved on this device. ' + x.message; el.appendChild(m); return; }
        }
        show(false);
        if (!(window.GH && GH.hasToken())) { const m = document.createElement('p'); m.className = 'cg-msg'; m.textContent = 'Saved on this device. Add a GitHub key at the bottom to share it with your other devices.'; el.appendChild(m); }
      };
    };
    show(false);
  }

  return { mount, plan, weightRate };
})();
