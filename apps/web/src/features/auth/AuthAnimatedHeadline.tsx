import styles from "./AuthSplitLayout.module.scss";

export interface AuthAnimatedHeadlineProps {
  lines: string[];
  compact?: boolean;
  variant?: "desktop" | "mobile";
}

export function AuthAnimatedHeadline({
  lines,
  compact = false,
  variant = "desktop"
}: AuthAnimatedHeadlineProps) {
  const fullText = lines.join(" ");
  let tokenIndex = 0;

  const totalTokens = lines.reduce(
    (sum, line) => sum + line.trim().split(/\s+/).filter(Boolean).length,
    0
  );

  const Tag = variant === "desktop" ? "h2" : "p";
  const className =
    variant === "desktop"
      ? `${styles.kineticHeadline} ${compact ? styles.kineticHeadlineRegister : ""}`
      : styles.mobileKinetic;

  return (
    <Tag className={className} aria-label={fullText}>
      {lines.map((line, lineIdx) => {
        const words = line.trim().split(/\s+/).filter(Boolean);
        const isLastLine = lineIdx === lines.length - 1;

        return (
          <span key={lineIdx} className={styles.headlineLine} aria-hidden="true">
            {words.map((word, wordIdx) => {
              const currentIdx = tokenIndex++;
              const isLastToken = currentIdx === totalTokens - 1;
              const isLastWordInLine = wordIdx === words.length - 1;

              return (
                <span key={`${lineIdx}-${wordIdx}`}>
                  <span
                    className={`${styles.wordToken} ${isLastToken ? styles.wordTail : ""}`}
                    style={{ animationDelay: `${100 + currentIdx * 65}ms` }}
                  >
                    {word}
                  </span>
                  {!isLastWordInLine ? " " : null}
                  {isLastLine && isLastToken ? <span className={styles.cursor} /> : null}
                </span>
              );
            })}
          </span>
        );
      })}
    </Tag>
  );
}
