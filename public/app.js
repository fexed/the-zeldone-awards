const app = document.querySelector('#app');
const toast = document.querySelector('#toast');
let state;
let archive = false;
let presenting = false;
let managing = false;
let nomineeReview;
let categoryIndex = 0;
let revealStep = 0;
let revealData = {};
let navigating = false;
const coverLookups = new Map();
let coverObserver;
const legacy2025 = [
  ['Best Ongoing', 'Helldivers 2'],
  ['Best Mobile', null],
  ['Best Score & Music', 'Clair Obscur Expedition 33'],
  ['Best Art Direction', 'Clair Obscur Expedition 33'],
  ['Best Movie', null],
  ['Best Narrative', 'Clair Obscur Expedition 33'],
  ['Best Audio Design', 'Clair Obscur Expedition 33'],
  ['Best Indie', 'Hollow Knight: Silksong'],
  ['Best Community Support', null],
  ['Best Multiplayer', 'Split Fiction'],
  ['Most Anticipated Game', 'Grand Theft Auto VI'],
  ['Content Creator of the Year', 'MoistCr1TiKaL'],
  ['Best Debut Indie', 'Clair Obscur Expedition 33'],
  ['Best RPG', null],
  ['Best Action adventure', 'Hollow Knight Silksong'],
  ['Best Action', null],
  ['Best Fighting Game', '2XKO'],
  ['Best Accessibility', null],
  ['Best Family Game', 'Split Fiction'],
  ['Best Simulation', null],
  ['Best Sports/Racing Game', 'Mario Kart World'],
  ['Best eSports Team', 'T2'],
  ['Best Game Direction', 'Clair Obscur Expedition 33'],
  ['Best eSports Game', 'League of Legends'],
  ['Best Performance', 'Ben Starr (Verso, Clair Obscur Expedition 33)'],
  ['Game of the Year', 'Clair Obscur Expedition 33']
];
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

async function api(url, body) {
  const response = await fetch(url, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function notify(message, error = false) {
  toast.textContent = message;
  toast.className = error ? 'show error' : 'show';
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { toast.className = ''; }, 3500);
}
async function refresh() {
  state = await api('/api/state');
  render();
}
function progress() {
  const active = ['proposal', 'vote', 'presentation'].indexOf(state.phase);
  return ['NOMINATE', 'VOTE', 'CELEBRATE'].map((name, i) =>
    `<div class="progress-step ${i === active ? 'active' : ''} ${i < active ? 'completed' : ''}"><span>${i < active ? '✓' : `0${i + 1}`}</span><b>${name}</b></div>`
  ).join('<div class="progress-line"></div>');
}
function identityCard() {
  const user = state.auth.user;
  return `<div class="identity"><div><span class="identity-icon">☺</span><div class="identity-label">${user ? `SIGNED IN AS <strong>${escapeHtml(user.name)}</strong><small>Telegram ID: ${escapeHtml(user.id)}</small>` : `TELEGRAM SIGN-IN<small>${state.auth.configured ? 'Sign in to save your picks.' : 'Telegram sign-in is not configured yet.'}</small>`}</div></div>${user ? '<button class="outline" type="button" id="sign-out">Sign out</button>' : state.auth.configured ? '<a class="sign-in" href="/auth/telegram">Sign in with Telegram →</a>' : ''}</div>`;
}
function render() {
  for (const [id, active] of [['current-edition', !archive], ['archive-edition', archive]]) {
    const button = document.querySelector(`#${id}`);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (archive) return renderArchive();
  if (presenting) return renderPresentation();
  if (managing && state.auth.user?.organizer) return renderNomineeReview();
  managing = false;
  const isProposal = state.phase === 'proposal';
  const isVote = state.phase === 'vote';
  const completed = state.categories.filter(c => isProposal ? c.proposal : c.vote).length;
  app.innerHTML = `
    <div class="journey"><div class="journey-label">CURRENT<br><strong>EDITION</strong></div><div class="progress">${progress()}</div><button class="text-button" id="refresh" title="Refresh the current phase">↻ <span>Refresh</span></button></div>
    ${state.phase === 'presentation' ? `
      <section class="show-ready"><div><div class="eyebrow">CURRENT EDITION</div><h2>Presentation</h2><p>${state.auth.user?.organizer ? 'Reveal the results category by category.' : 'The organizer will present the results.'}</p>${identityCard()}${state.auth.user?.organizer ? '<button class="primary" id="start-show">Start the presentation <span>↗</span></button>' : ''}</div><div class="show-icon">✦</div></section>
    ` : `
      <section class="content">
        <div class="section-top"><div><div class="eyebrow">CURRENT EDITION</div><h2>${isProposal ? 'Nominations' : 'Voting'}</h2><p>${isProposal ? 'Nominate one game per category.' : 'Choose one nominee per category.'}</p></div><div class="section-counter"><strong>${String(completed).padStart(2, '0')}<small> / ${state.categories.length}</small></strong><span>${isProposal ? 'NOMINATED' : 'VOTED'}</span></div></div>
        ${identityCard()}
        <div class="list-heading"><span>THE CATEGORIES</span><span>${isProposal ? 'YOUR NOMINATION' : 'YOUR VOTE'}</span></div>
        <div class="categories">${state.categories.map((category, i) => categoryCard(category, i)).join('')}</div>
      </section>
    `}
    ${state.auth.user?.organizer ? `<section class="host-bar"><div><span class="host-icon">✧</span><div><strong>Host controls</strong><p>${state.phase === 'proposal' ? 'Close nominations and open voting.' : state.phase === 'vote' ? 'Close voting and open the presentation.' : 'The presentation is ready.'}</p></div></div><div class="host-actions"><button class="outline" id="manage-nominees">Review nominees</button>${state.phase !== 'presentation' ? `<button class="outline" id="advance-phase">${state.phase === 'proposal' ? 'Open voting' : 'Close voting & start the show'} <span>→</span></button>` : ''}</div></section>` : ''}`;
  loadCovers();
}
function renderNomineeReview() {
  const locked = nomineeReview.phase === 'presentation';
  const canRemove = nomineeReview.phase === 'proposal';
  app.innerHTML = `<section class="content nominee-review"><div class="section-top"><div><div class="eyebrow">HOST CONTROLS</div><h2>Review nominees</h2><p>${locked ? 'Nominees are locked during the presentation.' : canRemove ? 'Add, rename or remove nominees before voting begins.' : 'Add or rename nominees, or merge duplicates while voting is open.'}</p><p>Total unique voters: ${escapeHtml(nomineeReview.totalVoters)}</p></div><button class="outline" id="back-from-nominees">Back</button></div>
    ${nomineeReview.categories.map(category => `<section class="review-category"><h3>${escapeHtml(category.name)}</h3><p class="category-vote-total">Total votes: ${escapeHtml(category.totalVotes)}</p>${category.candidates.length ? category.candidates.map(title => {
      const coverOverride = category.coverOverrides?.[title] ?? '';
      return `<div class="nominee-entry"><form class="nominee-edit" data-category="${escapeHtml(category.id)}" data-title="${escapeHtml(title)}">${coverMarkup(title, 'review-cover', coverOverride)}<input name="title" value="${escapeHtml(title)}" maxlength="120" aria-label="Nominee in ${escapeHtml(category.name)}" required ${locked ? 'disabled' : ''}><button class="outline" ${locked ? 'disabled' : ''}>Rename</button><button type="button" class="outline remove-nominee" ${canRemove ? '' : 'disabled'}>Remove</button></form>
        <form class="nominee-cover-form" data-category="${escapeHtml(category.id)}" data-title="${escapeHtml(title)}"><label>Voting cover <input name="identifier" value="${escapeHtml(coverOverride)}" placeholder="Steam ID or direct HTTPS image URL" aria-label="Steam app ID, store link or image URL for ${escapeHtml(title)}" required ${locked ? 'disabled' : ''}></label><button class="outline" ${locked ? 'disabled' : ''}>Set cover</button><button type="button" class="outline clear-cover" ${!coverOverride || locked ? 'disabled' : ''}>Use automatic</button></form>
        ${nomineeReview.phase === 'vote' && category.candidates.length > 1 ? `<form class="nominee-merge" data-category="${escapeHtml(category.id)}" data-title="${escapeHtml(title)}"><label>Merge into <select name="destination" aria-label="Merge ${escapeHtml(title)} into" required><option value="">Choose nominee</option>${category.candidates.filter(other => other !== title).map(other => `<option value="${escapeHtml(other)}">${escapeHtml(other)}</option>`).join('')}</select></label><button class="outline">Merge duplicate</button></form>` : ''}</div>`;
    }).join('') : '<p>No nominees yet.</p>'}<form class="nominee-add" data-category="${escapeHtml(category.id)}"><input name="title" maxlength="120" placeholder="Nominee name" aria-label="Add nominee in ${escapeHtml(category.name)}" required ${locked ? 'disabled' : ''}><button class="outline" ${locked ? 'disabled' : ''}>Add nominee</button></form></section>`).join('')}</section>`;
  loadCovers();
}
function coverMarkup(title, extraClass = '', overrideId = '') {
  const id = Number(overrideId);
  const validId = Number.isSafeInteger(id) && id > 0 ? id : '';
  const imageUrl = typeof overrideId === 'string' && overrideId.startsWith('https://') ? overrideId : '';
  const overrideAttributes = [
    validId ? `data-cover-id="${validId}"` : '',
    imageUrl ? `data-cover-url="${escapeHtml(imageUrl)}"` : ''
  ].filter(Boolean).join(' ');
  return `<span class="nominee-art ${extraClass}" data-cover-title="${escapeHtml(title)}"${overrideAttributes ? ` ${overrideAttributes}` : ''}><span class="cover-placeholder" aria-hidden="true">✦</span></span>`;
}
function steamCoverUrl(id) {
  return Number.isSafeInteger(id) && id > 0
    ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`
    : null;
}
async function lookupCover(title) {
  const cacheKey = title.trim().toLocaleLowerCase('en-US');
  if (!coverLookups.has(cacheKey)) {
    coverLookups.set(cacheKey, api(`/api/cover?title=${encodeURIComponent(title)}`).then(result => result.url).catch(() => null));
  }
  return coverLookups.get(cacheKey);
}
function loadCover(preview) {
  const title = preview.dataset.coverTitle;
  if (!title) return;
  const id = Number(preview.dataset.coverId);
  const directUrl = preview.dataset.coverUrl;
  const cover = directUrl?.startsWith('https://') ? Promise.resolve(directUrl)
    : Number.isSafeInteger(id) && id > 0 ? Promise.resolve(steamCoverUrl(id)) : lookupCover(title);
  cover.then(url => {
    if (!url || !preview.isConnected || preview.dataset.coverTitle !== title) return;
    preview.classList.add('has-cover');
    preview.innerHTML = `<img src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.remove('has-cover');this.remove()"><span class="cover-placeholder" aria-hidden="true">✦</span>`;
  });
}
function loadCovers() {
  if (!app.querySelectorAll) return;
  if (coverObserver) coverObserver.disconnect();
  const previews = app.querySelectorAll('.nominee-art');
  if (typeof IntersectionObserver === 'undefined') {
    previews.forEach(loadCover);
    return;
  }
  coverObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      coverObserver.unobserve(entry.target);
      loadCover(entry.target);
    }
  });
  previews.forEach(preview => coverObserver.observe(preview));
}
function updateReviewCover(input) {
  const form = input.closest('.nominee-edit');
  const preview = form?.querySelector('.nominee-art');
  if (!preview) return;
  const title = input.value.trim();
  preview.dataset.coverTitle = title;
  preview.classList.remove('has-cover');
  preview.innerHTML = '<span class="cover-placeholder" aria-hidden="true">✦</span>';
  loadCover(preview);
}
async function openNomineeReview() {
  nomineeReview = await api('/api/nominees');
  managing = true;
  render();
}
function renderArchive() {
  app.innerHTML = `<section class="content archive"><div class="section-top"><div><div class="eyebrow">PAST EDITION</div><h1>2025 results</h1><p>The winners of the 2025 Zeldone Awards.</p></div><div class="archive-year">2025</div></div>
    <div class="archive-heading"><span>CATEGORY</span><span>WINNER</span></div>
    <div class="archive-list">${legacy2025.map(([category, winner]) => `<div class="archive-row"><span>${escapeHtml(category)}</span><strong class="${winner ? '' : 'no-winner'}">${winner ? escapeHtml(winner) : 'No winner'}</strong></div>`).join('')}</div>
  </section>`;
}
function categoryCard(category, index) {
  const nominated = state.phase === 'proposal';
  const selected = nominated ? category.proposal : category.vote;
  const disabled = !state.auth.user;
  return `<article class="category-card ${nominated ? '' : 'voting-card'}"><div class="category-number">${String(index + 1).padStart(2, '0')}</div><div class="category-info"><h3>${escapeHtml(category.name)}</h3></div>
    <form class="pick-form ${nominated ? '' : 'vote-form'}" data-category="${category.id}">${nominated
      ? `<input name="title" maxlength="120" placeholder="Enter a game title..." value="${escapeHtml(selected)}" aria-label="Nomination for ${escapeHtml(category.name)}" required ${disabled ? 'disabled' : ''}>`
      : `<fieldset class="nominee-grid" aria-label="Vote for ${escapeHtml(category.name)}" ${disabled ? 'disabled' : ''}>${category.candidates.length ? category.candidates.map(title => `<label class="nominee-option"><input type="radio" name="title" value="${escapeHtml(title)}" ${selected === title ? 'checked' : ''} required>${coverMarkup(title, '', category.coverOverrides?.[title])}<span>${escapeHtml(title)}</span></label>`).join('') : '<p>No nominations yet.</p>'}</fieldset>`}
    <button class="pick-button ${selected ? 'saved' : ''}" ${disabled || (!nominated && !category.candidates.length) ? 'disabled' : ''}>${selected ? '✓ Saved' : 'Save'} <span>↗</span></button></form></article>`;
}
function presentationCategories() {
  return [
    ...state.categories.filter(category => category.id !== 'game-of-the-year'),
    ...state.categories.filter(category => category.id === 'game-of-the-year')
  ];
}
function updatePickButton(form) {
  const category = state.categories.find(item => item.id === form.dataset.category);
  if (!category) return;
  const saved = state.phase === 'proposal' ? category.proposal : category.vote;
  const current = (new FormData(form).get('title') || '').trim().replace(/\s+/g, ' ');
  const button = form.querySelector('.pick-button');
  const matches = Boolean(saved && current === saved);
  button.classList.toggle('saved', matches);
  button.innerHTML = `${matches ? '✓ Saved' : 'Save'} <span>↗</span>`;
}
async function showStage(index, step) {
  if (navigating) return;
  navigating = true;
  try {
    const stage = ['candidates', 'finalists', 'winner'][step];
    const data = await api('/api/reveal', { category: presentationCategories()[index].id, stage });
    categoryIndex = index;
    revealStep = step;
    revealData = data;
    presenting = true;
    renderPresentation();
  } finally { navigating = false; }
}
function renderPresentation() {
  const category = presentationCategories()[categoryIndex];
  const stages = ['THE NOMINEES', 'THE TOP THREE', 'THE WINNER'];
  let content = '';
  if (revealStep === 0) {
    content = revealData.candidates?.length ? `<div class="reveal-grid">${revealData.candidates.map(title => `<div class="reveal-item"><span>✦</span>${escapeHtml(title)}</div>`).join('')}</div>` : '<p class="empty-reveal">No nominations in this category.</p>';
  } else if (revealStep === 1) {
    content = revealData.finalists?.length ? `<p class="reveal-hint">IN NO PARTICULAR ORDER</p><div class="reveal-grid finalists">${revealData.finalists.map(title => `<div class="reveal-item"><span>✦</span>${escapeHtml(title)}</div>`).join('')}</div>` : '<p class="empty-reveal">No votes were cast in this category.</p>';
  } else {
    content = revealData.winners?.length ? `<div class="winner-star">✦</div><div class="winner-label">${revealData.winners.length > 1 ? 'IT’S A TIE!' : 'AND THE AWARD GOES TO'}</div><div class="winner-title">${revealData.winners.map(item => escapeHtml(item.title)).join(' <span>&</span> ')}</div><div class="results">${revealData.results.map(item => `<div><span>${item.rank === 1 ? '✦' : `#${item.rank}`} &nbsp; ${escapeHtml(item.title)}</span><strong>${item.percentage}%</strong></div>`).join('')}</div>` : '<p class="empty-reveal">No votes were cast. No winner this time.</p>';
  }
  app.innerHTML = `<section class="presentation"><div class="presentation-top"><span>✦ &nbsp; THE ZELDONE AWARDS</span><button class="text-button light" id="exit-show">Exit presentation &nbsp; ×</button></div><div class="presentation-body"><div class="presentation-count">CATEGORY ${String(categoryIndex + 1).padStart(2, '0')} / ${state.categories.length} &nbsp; · &nbsp; ${stages[revealStep]}</div><h1>${escapeHtml(category.name)}<span>.</span></h1><div class="reveal-rule"></div>${content}</div><div class="presentation-controls"><button class="outline light" id="previous" ${categoryIndex === 0 && revealStep === 0 ? 'disabled' : ''}>← &nbsp; Previous</button><div class="stage-dots">${[0, 1, 2].map(i => `<span class="${i === revealStep ? 'current' : ''}"></span>`).join('')}</div><button class="primary" id="next">${revealStep < 2 ? 'Reveal next' : categoryIndex < state.categories.length - 1 ? 'Next category' : 'Finish the show'} &nbsp; →</button></div><p class="keyboard-hint">USE THE ARROW KEYS OR SPACE TO ADVANCE</p></section>`;
}
async function advance() {
  if (navigating) return;
  if (revealStep < 2) await showStage(categoryIndex, revealStep + 1);
  else if (categoryIndex < state.categories.length - 1) await showStage(categoryIndex + 1, 0);
  else { presenting = false; return refresh(); }
}
async function previous() {
  if (navigating) return;
  if (revealStep > 0) await showStage(categoryIndex, revealStep - 1);
  else if (categoryIndex > 0) await showStage(categoryIndex - 1, 2);
  else return;
}
async function run(action) {
  try { await action(); } catch (error) { notify(error.message, true); }
}
app.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  run(async () => {
    if (form.classList.contains('nominee-merge')) {
      const destination = new FormData(form).get('destination');
      if (!confirm(`Merge ${form.dataset.title} into ${destination}? The source will be removed and its votes transferred.`)) return;
      await api('/api/nominee', { category: form.dataset.category, title: form.dataset.title, destination, action: 'merge' });
      await openNomineeReview();
      notify('Nominees merged.');
      return;
    }
    if (form.classList.contains('nominee-add')) {
      await api('/api/nominee', { category: form.dataset.category, title: new FormData(form).get('title'), action: 'add' });
      await openNomineeReview();
      notify('Nominee added.');
      return;
    }
    if (form.classList.contains('nominee-edit')) {
      await api('/api/nominee', { category: form.dataset.category, title: form.dataset.title, action: 'rename', newTitle: new FormData(form).get('title') });
      await openNomineeReview();
      notify('Nominee updated.');
      return;
    }
    if (form.classList.contains('nominee-cover-form')) {
      await api('/api/nominee-cover', {
        category: form.dataset.category, title: form.dataset.title,
        action: 'set', identifier: new FormData(form).get('identifier')
      });
      await openNomineeReview();
      notify('Voting cover saved.');
      return;
    }
    if (form.classList.contains('pick-form')) {
      if (!state.auth.user) throw new Error('Sign in with Telegram first.');
      const phase = state.phase;
      const userId = state.auth.user.id;
      const title = new FormData(form).get('title');
      const button = form.querySelector('.pick-button');
      if (button.disabled) return;
      button.disabled = true;
      try {
        const result = await api(phase === 'proposal' ? '/api/proposal' : '/api/vote', { title, category: form.dataset.category });
        if (state.phase === phase && state.auth.user?.id === userId) {
          const category = state.categories.find(item => item.id === form.dataset.category);
          if (category) category[phase === 'proposal' ? 'proposal' : 'vote'] = result.title;
          if (form.isConnected) updatePickButton(form);
          const counter = document.querySelector('.section-counter strong');
          if (counter) {
            const completed = state.categories.filter(item => phase === 'proposal' ? item.proposal : item.vote).length;
            counter.innerHTML = `${String(completed).padStart(2, '0')}<small> / ${state.categories.length}</small>`;
          }
        }
        notify('Your pick is saved.');
      } finally {
        button.disabled = false;
      }
    }
  });
});
for (const eventName of ['input', 'change']) {
  app.addEventListener(eventName, event => {
    const form = event.target.closest('.pick-form');
    if (form) updatePickButton(form);
    if (form === null && event.target.name === 'title' && event.target.closest('.nominee-edit')) updateReviewCover(event.target);
  });
}
app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  run(async () => {
    if (button.id === 'manage-nominees') await openNomineeReview();
    if (button.id === 'back-from-nominees') { managing = false; await refresh(); }
    if (button.classList.contains('remove-nominee')) {
      const form = button.closest('.nominee-edit');
      if (!confirm(`Remove ${form.dataset.title} from this category?`)) return;
      await api('/api/nominee', { category: form.dataset.category, title: form.dataset.title, action: 'remove' });
      await openNomineeReview();
      notify('Nominee removed.');
    }
    if (button.classList.contains('clear-cover')) {
      const form = button.closest('.nominee-cover-form');
      await api('/api/nominee-cover', { category: form.dataset.category, title: form.dataset.title, action: 'clear' });
      await openNomineeReview();
      notify('Using the automatic cover again.');
    }
    if (button.id === 'refresh') { await refresh(); notify('You’re up to date.'); }
    if (button.id === 'sign-out') { await api('/api/logout', {}); await refresh(); notify('Signed out.'); }
    if (button.id === 'advance-phase') {
      const next = state.phase === 'proposal' ? 'vote' : 'presentation';
      const message = next === 'vote' ? 'Open voting? Nominations will close and cannot be changed.' : 'Close voting and start the show? Votes can no longer be changed.';
      if (!confirm(message)) return;
      await api('/api/phase', { phase: next });
      await refresh();
    }
    if (button.id === 'start-show') await showStage(0, 0);
    if (button.id === 'exit-show' && !navigating) { presenting = false; await refresh(); }
    if (button.id === 'next') await advance();
    if (button.id === 'previous') await previous();
  });
});
document.querySelector('#current-edition').addEventListener('click', () => { archive = false; managing = false; run(refresh); });
document.querySelector('#archive-edition').addEventListener('click', () => { archive = true; presenting = false; managing = false; render(); });
document.addEventListener('keydown', event => {
  if (!presenting || event.repeat || ['INPUT', 'SELECT', 'BUTTON'].includes(event.target.tagName)) return;
  if (event.key === 'ArrowRight' || event.key === ' ') { event.preventDefault(); run(advance); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); run(previous); }
});
run(refresh);
if (new URLSearchParams(location.search).get('login') === 'failed') {
  history.replaceState(null, '', '/');
  notify('Telegram sign-in failed or expired. Please try again.', true);
}
