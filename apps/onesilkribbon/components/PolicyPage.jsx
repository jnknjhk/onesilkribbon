export default function PolicyPage({ children }) {
  return (
    <>
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>
        <div className="policy-wrap">{children}</div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        .policy-wrap {
          max-width: 780px;
          margin: 0 auto;
          padding: 80px 60px 120px;
        }
        .policy-wrap h1 {
          font-family: var(--font-display);
          font-size: 38px;
          font-weight: 300;
          color: var(--ink);
          margin-bottom: 10px;
          line-height: 1.15;
        }
        .policy-wrap .updated {
          font-size: 10px;
          letter-spacing: .14em;
          text-transform: uppercase;
          color: var(--osr-muted);
          margin-bottom: 56px;
          padding-bottom: 32px;
          border-bottom: 1px solid var(--sand);
        }
        .policy-wrap h2 {
          font-family: var(--font-display);
          font-size: 22px;
          font-weight: 300;
          color: var(--ink);
          margin: 48px 0 16px;
        }
        .policy-wrap p, .policy-wrap li {
          font-size: 15px;
          font-weight: 400;
          line-height: 2.1;
          color: var(--osr-muted);
          margin-bottom: 12px;
        }
        .policy-wrap ul {
          padding-left: 20px;
          margin-bottom: 12px;
        }
        .policy-wrap a { color: var(--osr-gold); text-decoration: underline; text-underline-offset: 2px; }
        .policy-wrap a:hover { color: var(--deep); }
        @media(max-width: 768px) {
          .policy-wrap { padding: 48px 24px 80px; }
          .policy-wrap h1 { font-size: 28px; }
        }
      ` }} />
    </>
  )
}
