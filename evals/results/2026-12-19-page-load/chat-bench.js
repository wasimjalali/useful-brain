// Usage (Aside REPL, signed in to the target): define BASE, QUESTIONS and RUNS, then paste this file. Asks each question in a fresh chat; times Enter until Stop turns back into Send.
const results = [];
for (let r = 0; r < RUNS; r++) {
  for (const q of QUESTIONS) {
    const t = await openTab(BASE + '/chat', { waitUntil: 'domcontentloaded' });
    const box = page.getByLabel('Question');
    await box.waitFor({ timeout: 20000 });
    await box.fill(q);
    const t0 = Date.now();
    await box.press('Enter');
    let ok = true;
    try {
      await page.getByRole('button', { name: 'Stop' }).waitFor({ timeout: 10000 });
      await page.getByRole('button', { name: 'Stop' }).waitFor({ state: 'detached', timeout: 90000 });
    } catch { ok = false; }
    const ms = Date.now() - t0;
    const url = page.url();
    results.push({ q: q.slice(0, 40), ms, ok, url: url.replace(BASE, '') });
    console.log('TURN ' + JSON.stringify(results.at(-1)));
    await closeTab(t);
  }
}
