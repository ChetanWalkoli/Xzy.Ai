import { AuthAnimatedHeadline } from "./AuthAnimatedHeadline";
import { AuthProductPreview, type AuthPreviewVariant } from "./AuthProductPreview";
import styles from "./AuthSplitLayout.module.scss";

interface BrandCopy {
  pill: string;
  intro: string;
  desktopLines: string[];
  mobileLines: string[];
  support: string;
}

const BRAND_COPY: Record<AuthPreviewVariant, BrandCopy> = {
  login: {
    pill: "xzy.ai / WRITING STUDIO",
    intro: "Writing, with a more natural voice.",
    desktopLines: ["MAKE EVERY", "WORD SOUND", "MORE HUMAN."],
    mobileLines: ["MAKE EVERY WORD", "SOUND MORE HUMAN."],
    support:
      "Refine your writing, preserve your meaning, and find a more natural way to express your ideas."
  },
  register: {
    pill: "xzy.ai / NEW WORKSPACE",
    intro: "Your ideas deserve better words.",
    desktopLines: ["START WITH", "YOUR IDEAS.", "REFINE EVERY", "WORD."],
    mobileLines: ["START WITH YOUR IDEAS.", "REFINE EVERY WORD."],
    support:
      "Bring your draft. Refine your expression. Create writing that feels natural and clear."
  }
};

export interface AuthBrandPanelProps {
  variant: AuthPreviewVariant;
}

export function AuthBrandPanel({ variant }: AuthBrandPanelProps) {
  const copy = BRAND_COPY[variant];

  return (
    <aside className={styles.right} aria-label="About xzy.ai">
      <div className={styles.rightInner}>
        <div className={styles.pill}>
          <span className={styles.pillDot} aria-hidden="true" />
          <span>{copy.pill}</span>
        </div>

        <div className={styles.kineticBlock}>
          <p className={styles.introLine}>{copy.intro}</p>
          <AuthAnimatedHeadline
            lines={copy.desktopLines}
            compact={variant === "register"}
            variant="desktop"
          />
        </div>

        <p className={styles.supportCopy}>{copy.support}</p>

        <AuthProductPreview variant={variant} />
      </div>
    </aside>
  );
}

export function AuthMobileBanner({ variant }: AuthBrandPanelProps) {
  const copy = BRAND_COPY[variant];

  return (
    <div className={styles.mobileHero} aria-hidden="false">
      <span className={styles.mobilePill}>
        <span className={styles.pillDot} aria-hidden="true" />
        <span>{copy.pill}</span>
      </span>
      <AuthAnimatedHeadline lines={copy.mobileLines} variant="mobile" />
    </div>
  );
}
