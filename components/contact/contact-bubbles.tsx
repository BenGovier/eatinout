import styles from "./contact-bubbles.module.css"

export function ContactBubbles({ className = "" }: { className?: string }) {
  return (
    <div className={className} aria-hidden="true">
      <div className={styles.scene}>
        <div className={`${styles.bubble} ${styles.secondary}`}>
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
        </div>
        <div className={`${styles.bubble} ${styles.primary} ${styles.typing}`}>
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
        </div>
      </div>
    </div>
  )
}
