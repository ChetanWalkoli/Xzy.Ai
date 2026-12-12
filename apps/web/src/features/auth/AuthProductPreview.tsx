import { Icon } from "../../components/ui/Icon";
import styles from "./AuthSplitLayout.module.scss";

export type AuthPreviewVariant = "login" | "register";

interface PreviewCopy {
  stepLeft: string;
  stepActive: string;
  stepRight: string;
  original: string;
  refined: string;
  footerLeft: string;
  footerRight: string;
}

const PREVIEW_COPY: Record<AuthPreviewVariant, PreviewCopy> = {
  login: {
    stepLeft: "DRAFT",
    stepActive: "NATURAL · BALANCED",
    stepRight: "REFINED",
    original:
      "It is important to note that effective communication plays a significant role in professional environments.",
    refined: "Clear communication makes a real difference in professional settings.",
    footerLeft: "15 words → 10 words",
    footerRight: "Meaning preserved"
  },
  register: {
    stepLeft: "IDEAS",
    stepActive: "PROFESSIONAL · MED",
    stepRight: "CLEAR COPY",
    original:
      "We would like to take this opportunity to inform all stakeholders regarding the upcoming quarterly review meeting.",
    refined:
      "Our quarterly review meeting is coming up, and we wanted to share the key details with everyone early.",
    footerLeft: "100 free starter credits",
    footerRight: "1 credit / 100 words"
  }
};

export interface AuthProductPreviewProps {
  variant: AuthPreviewVariant;
}

export function AuthProductPreview({ variant }: AuthProductPreviewProps) {
  const copy = PREVIEW_COPY[variant];

  return (
    <div className={styles.previewCard} aria-label="Illustrative xzy.ai writing workspace preview">
      <div className={styles.pipelineBar} aria-hidden="true">
        <div className={styles.pipeNode}>
          <Icon name="documents" size={14} />
          <span>{copy.stepLeft}</span>
        </div>
        <span className={styles.pipeConnector} />
        <div className={`${styles.pipeNode} ${styles.pipeNodeActive}`}>
          <Icon name="pen" size={14} />
          <span>{copy.stepActive}</span>
        </div>
        <span className={styles.pipeConnector} />
        <div className={styles.pipeNode}>
          <Icon name="check" size={14} />
          <span>{copy.stepRight}</span>
        </div>
      </div>

      <div className={styles.previewSheet}>
        <div className={styles.previewPane}>
          <div className={styles.paneHeader}>
            <span className={styles.paneLabel}>ORIGINAL DRAFT</span>
            <span className={styles.sampleBadge}>Sample preview</span>
          </div>
          <p className={`${styles.paneText} ${styles.paneTextDraft}`}>{copy.original}</p>
        </div>

        <div className={`${styles.previewPane} ${styles.previewPaneRefined}`}>
          <div className={styles.paneHeader}>
            <span className={`${styles.paneLabel} ${styles.paneLabelTeal}`}>REFINED WRITING</span>
          </div>
          <p className={styles.paneText}>{copy.refined}</p>
        </div>
      </div>

      <div className={styles.previewFooter}>
        <span>{copy.footerLeft}</span>
        <span className={styles.previewFooterAccent}>{copy.footerRight}</span>
      </div>
    </div>
  );
}
