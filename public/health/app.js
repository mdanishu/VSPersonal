const $ = selector => document.querySelector(selector)
const defaults = {
  'barbell-romanian-deadlift': 'Watch for squatting instead of hinging. Use the same hip hinge with dumbbells.',
  'dumbbell-incline-bench-press': 'Watch for flared elbows.',
  'dumbbell-reverse-lunge': 'Watch for knees caving in.',
  'dumbbell-lateral-raise': 'Watch for swinging your body.',
  'dumbbell-farmer-carry': 'Watch for shrugging or tipping to one side.',
  'lat-pulldown': 'Watch for leaning far back.'
}
const key = 'viden.health.favorites.v1'
const viewer = $('#viewer')
const editor = $('#editor')
let catalog, saved, editing
let favoritesOnly = true
let limit = 24
let temporary = false

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(data?.ids) && data.notes && typeof data.notes === 'object') {
      const ids = [...new Set(data.ids.filter(id => catalog.has(id)))]
      const notes = Object.fromEntries(Object.entries(data.notes)
        .filter(([id, note]) => catalog.has(id) && typeof note === 'string'))
      return { ids, notes }
    }
  } catch { temporary = true }
  return { ids: Object.keys(defaults), notes: {} }
}

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(saved))
    temporary = false
  } catch { temporary = true }
  render()
}

function collection(onlySaved) {
  favoritesOnly = onlySaved
  limit = 24
  $('#filters').hidden = favoritesOnly
  $('#favorites').setAttribute('aria-pressed', String(onlySaved))
  $('#all').setAttribute('aria-pressed', String(!onlySaved))
  render()
}

function card([id, name, muscles]) {
  const node = $('#card').content.firstElementChild.cloneNode(true)
  const isSaved = saved.ids.includes(id)
  const cue = saved.notes[id] ?? defaults[id] ?? ''
  node.querySelector('small').textContent = muscles.slice(0, 2).join(' · ')
  node.querySelector('h2').textContent = name
  node.querySelector('p').textContent = cue || muscles.join(' · ')
  const star = node.querySelector('.star')
  star.textContent = isSaved ? '★' : '☆'
  star.setAttribute('aria-pressed', String(isSaved))
  star.title = isSaved ? 'Remove from favorites' : 'Add to favorites'
  star.setAttribute('aria-label', star.title + ' — ' + name)
  star.onclick = () => {
    const index = [...$('#cards').children].indexOf(node)
    if (isSaved) saved.ids = saved.ids.filter(item => item !== id)
    else saved.ids.push(id)
    save()
    const stars = document.querySelectorAll('.star')
    ;(stars[index] || stars[stars.length - 1] || $('#all')).focus({preventScroll:true})
  }
  const edit = node.querySelector('.edit')
  edit.hidden = !isSaved
  edit.textContent = cue ? 'Edit cue' : 'Add cue'
  edit.onclick = () => {
    editing = id
    $('#title').textContent = name
    $('textarea').value = cue
    editor.showModal()
  }
  node.querySelector('.play').onclick = () => {
    const url = 'https://cihataykas.github.io/talktofit-3d-exercises/#' + encodeURIComponent(id) + '/male'
    $('#external').href = url
    $('#cue').textContent = name + (cue ? ' · ' + cue : '')
    $('iframe').src = url
    viewer.showModal()
  }
  return node
}

function render() {
  const words = $('#search').value.toLowerCase().trim().split(/\s+/)
  const muscle = $('#muscle').value
  const rows = favoritesOnly ? saved.ids.map(id => catalog.get(id)) :
    [...catalog.values()].filter(([id, name, muscles]) => {
      const haystack = (name + ' ' + id + (id.includes('romanian-deadlift') ? ' rdl' : '')).toLowerCase()
      return (!muscle || muscles.includes(muscle)) && words.every(word => haystack.includes(word))
    })
  $('#favorites').textContent = 'Favorites · ' + saved.ids.length
  $('#all').textContent = 'All exercises · ' + catalog.size
  const message = favoritesOnly ? 'Star an exercise in All exercises to add it here.' :
    rows.length ? rows.length + ' results · Select ☆ to save an exercise.' : 'No matches. Try another search or muscle.'
  $('#status').textContent = (temporary ? 'Storage unavailable. Changes last for this session only. ' : '') + message
  $('#cards').replaceChildren(...rows.slice(0,limit).map(card))
  $('#more').hidden = rows.length <= limit
}

async function init() {
  const response = await fetch('/health/catalog.json')
  if (!response.ok) throw new Error('Catalog unavailable')
  const rows = await response.json()
  catalog = new Map(rows.map(row => [row[0], row]))
  saved = restore()
  for (const name of [...new Set(rows.flatMap(row => row[2]))].sort()) {
    $('#muscle').add(new Option(name, name))
  }
  $('#favorites').onclick = () => collection(true)
  $('#all').onclick = () => collection(false)
  $('#search').oninput = $('#muscle').onchange = () => collection(false)
  $('#more').onclick = () => { limit += 24; render() }
  $('#close').onclick = () => viewer.close()
  viewer.onclose = () => $('iframe').removeAttribute('src')
  $('#cancel').onclick = () => editor.close()
  $('form').onsubmit = event => {
    event.preventDefault()
    saved.notes[editing] = $('textarea').value.trim()
    editor.close()
    save()
  }
  render()
}

init().catch(() => { $('#status').textContent = 'Could not load the exercise library. Reload to try again.' })
