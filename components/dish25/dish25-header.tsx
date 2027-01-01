export function Dish25Header() {
  return (
    <header className="d25-header">
      <div className="d25-header-inner">
        <img src="/images/eatinoutlogo.webp" alt="EatinOut" width={148} height={38} className="d25-header-eatinout" />
        <span className="d25-header-x" aria-hidden="true">
          {"×"}
        </span>
        <img
          src="/images/dish25/dishcover-wordmark.webp"
          alt="Dishcover in Food"
          width={648}
          height={191}
          className="d25-header-partner"
        />
      </div>
    </header>
  )
}
