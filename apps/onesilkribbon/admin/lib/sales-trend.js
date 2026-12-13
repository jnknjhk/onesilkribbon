const london = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' })

export function salesTrend(rows, now, paid) {
  // Anchor date arithmetic at UTC noon to avoid skipping or repeating a London day at DST.
  const noon = Date.parse(london.format(now) + 'T12:00:00Z')
  const days = new Map(Array.from({length: 30}, (_, i) => {
    const day = london.format(noon - (29 - i) * 86400000)
    return [day, { day, orders: 0, pence: 0 }]
  }))
  for (const row of rows) {
    const day = days.get(london.format(new Date((paid && row.paid_at) || row.created_at)))
    if (!day) continue
    day.orders++
    day.pence += Math.round(Number(row.total_gbp) * 100)
  }
  return [...days.values()]
}
