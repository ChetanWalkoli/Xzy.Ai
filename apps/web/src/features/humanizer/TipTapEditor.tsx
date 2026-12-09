import { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import styles from "./HumanizerPages.module.scss";

export interface TipTapEditorProps {
  value: string;
  onChange: (plainText: string) => void;
  disabled?: boolean;
}

export function TipTapEditor({ value, onChange, disabled = false }: TipTapEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        blockquote: false,
        horizontalRule: false
      }),
      Placeholder.configure({
        placeholder: "Paste or write your text here to humanize..."
      })
    ],
    content: value
      ? value
          .split(/\n{2,}/)
          .map((p) => `<p>${p.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`)
          .join("")
      : "",
    editable: !disabled,
    editorProps: {
      attributes: {
        class: styles.tiptapContent ?? "tiptap-content",
        "aria-label": "Original text editor"
      }
    },
    onUpdate: ({ editor: ed }) => {
      onChange(ed.getText({ blockSeparator: "\n\n" }));
    }
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor) return;
    const current = editor.getText({ blockSeparator: "\n\n" });
    if (value === "" && current !== "") {
      editor.commands.clearContent(false);
    } else if (value !== "" && current !== value && !editor.isFocused) {
      const html = value
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`)
        .join("");
      editor.commands.setContent(html, false);
    }
  }, [editor, value]);

  return (
    <div className={styles.editorBox}>
      <EditorContent editor={editor} />
    </div>
  );
}
