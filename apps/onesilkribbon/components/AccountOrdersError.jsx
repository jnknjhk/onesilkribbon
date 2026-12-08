export default function AccountOrdersError({ error, retry }) {
  const expired = error === 'session-expired'

  return (
    <div style={{ padding: '48px 24px', textAlign: 'center' }}>
      <p role="alert" style={{ fontSize: 13, color: 'var(--deep)' }}>
        {expired
          ? 'Your session has expired. Please sign out and sign in again.'
          : 'We could not load your orders.'}
      </p>
      {!expired && (
        <button type="button" className="btn-text" style={{ marginTop: 16 }} onClick={retry}>
          Try again
        </button>
      )}
    </div>
  )
}
