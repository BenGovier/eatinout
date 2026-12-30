export function Dish25Header() {
  return (
    <header className="d25-header">
      <div className="d25-header-inner">
        <img src="/images/eatinoutlogo.webp" alt="EatinOut" width={148} height={38} className="d25-header-eatinout" />
        <span className="d25-header-x" aria-hidden="true">
          {"×"}
        </span>
        {/* The supplied artwork is a circular badge; this window crops it to the wordmark band without altering the file. */}
        <span className="d25-header-partner">
          <img src="/images/dish25/dishcover-in-food.webp" alt="Dishcover in Food" width={1254} height={1254} />
        </span>
      </div>
    </header>
  )
}
