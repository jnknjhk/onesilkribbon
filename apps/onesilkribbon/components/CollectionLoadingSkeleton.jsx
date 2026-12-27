export default function CollectionLoadingSkeleton() {
  return (
    <div className="coll-page osr-skeleton-page" aria-busy="true" aria-label="Loading collection">
      <div className="osr-skel-hero">
        <div className="osr-skel-hero-inner">
          <div className="osr-skel-line" style={{ width: 130, height: 10 }} />
          <div className="osr-skel-line" style={{ width: 280, maxWidth: '72%', height: 38, marginTop: 18 }} />
          <div className="osr-skel-line" style={{ width: 420, maxWidth: '88%', height: 14, marginTop: 22 }} />
        </div>
      </div>

      <div className="coll-body">
        <div className="osr-skel-toolbar">
          <div className="osr-skel-line" style={{ width: 96, height: 14 }} />
          <div className="osr-skel-line" style={{ width: 140, height: 32 }} />
        </div>
        <div className="coll-grid">
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className="osr-skel-card">
              <div className="osr-skel-media" />
              <div className="osr-skel-line" style={{ width: '78%', height: 15, marginTop: 14 }} />
              <div className="osr-skel-line" style={{ width: '42%', height: 12, marginTop: 8 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
