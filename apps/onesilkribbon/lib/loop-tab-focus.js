export function loopTabFocus(event, controls, active, contains) {
  const first = controls[0]
  if (!first) return
  const last = controls.at(-1)
  const boundary = event.shiftKey ? first : last
  if (active !== boundary && contains(active)) return

  event.preventDefault()
  const target = event.shiftKey ? last : first
  target.focus()
}
