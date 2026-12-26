export default function ProductLoading() {
  return (
    <div className="osr-skel-product" aria-busy="true" aria-label="Loading product">
      <div className="osr-skel-product-grid">
        <div>
          <div className="osr-skel-product-media" />
          <div className="osr-skel-thumbs">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="osr-skel-thumb" />
            ))}
          </div>
        </div>

        <div className="osr-skel-product-info">
          <div className="osr-skel-line" style={{ width: 120, height: 10 }} />
          <div className="osr-skel-line" style={{ width: '82%', height: 34, marginTop: 14 }} />
          <div className="osr-skel-line" style={{ width: 96, height: 30, marginTop: 28 }} />
          <div className="osr-skel-divider" />
          <div className="osr-skel-line" style={{ width: 72, height: 10 }} />
          <div className="osr-skel-pills">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="osr-skel-pill" />
            ))}
          </div>
          <div className="osr-skel-line" style={{ width: 72, height: 10, marginTop: 22 }} />
          <div className="osr-skel-pills">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="osr-skel-pill" style={{ width: 62 }} />
            ))}
          </div>
          <div className="osr-skel-btn" />
        </div>
      </div>
    </div>
  )
}
