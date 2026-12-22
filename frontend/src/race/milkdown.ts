import { CrepeBuilder } from '@milkdown/crepe/builder';
import { blockEdit } from '@milkdown/crepe/feature/block-edit';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar } from '@milkdown/crepe/feature/toolbar';
import { topBar } from '@milkdown/crepe/feature/top-bar';
import '@milkdown/crepe/theme/common/prosemirror.css';
import '@milkdown/crepe/theme/common/reset.css';
import '@milkdown/crepe/theme/common/block-edit.css';
import '@milkdown/crepe/theme/common/cursor.css';
import '@milkdown/crepe/theme/common/link-tooltip.css';
import '@milkdown/crepe/theme/common/list-item.css';
import '@milkdown/crepe/theme/common/placeholder.css';
import '@milkdown/crepe/theme/common/toolbar.css';
import '@milkdown/crepe/theme/common/table.css';
import '@milkdown/crepe/theme/common/top-bar.css';
import type { Locale } from '../i18n';

/**
 * A WYSIWYG editor of Markdown (Milkdown's Crepe), loaded only when it is shown: a bar of formats at the top, a menu of
 * the selection, "/" for the kinds of blocks, tables, links. Without what needs more (images, code with highlighting,
 * maths, tasks), nor what is online. Its colours are those of the theme of the app (see MarkdownEditor.vue).
 */

// The texts of the editor in the languages of the app, those used without the features left out (English by default)
const LOCALES: Partial<Record<Locale, Record<string, string>>> = {
  fr: {
    'common.confirm': 'Valider',
    'placeholder.text': 'Écrire, ou « / » pour un titre, une liste, un tableau…',
    'format.bold': 'Gras',
    'format.italic': 'Italique',
    'format.strikethrough': 'Barré',
    'format.inlineCode': 'Code',
    'format.link': 'Lien',
    'block.paragraph': 'Paragraphe',
    'block.heading1': 'Titre 1',
    'block.heading2': 'Titre 2',
    'block.heading3': 'Titre 3',
    'block.heading4': 'Titre 4',
    'block.heading5': 'Titre 5',
    'block.heading6': 'Titre 6',
    'block.quote': 'Citation',
    'block.divider': 'Séparateur',
    'block.bulletList': 'Liste à puces',
    'block.orderedList': 'Liste numérotée',
    'block.table': 'Tableau',
    'block.codeBlock': 'Bloc de code',
    'slashMenu.textGroup': 'Texte',
    'slashMenu.listGroup': 'Listes',
    'slashMenu.advancedGroup': 'Avancé',
    'slashMenu.text': 'Texte',
    'slashMenu.bulletList': 'Liste à puces',
    'slashMenu.orderedList': 'Liste numérotée',
    'slashMenu.codeBlock': 'Code',
    'blockHandle.add': 'Ajouter un bloc',
    'link.placeholder': 'Coller le lien…',
    'link.copy': 'Copier le lien',
    'link.edit': 'Modifier le lien',
    'link.remove': 'Retirer le lien',
    'table.addRow': 'Ajouter une ligne',
    'table.addColumn': 'Ajouter une colonne',
    'table.deleteRow': 'Supprimer la ligne',
    'table.deleteColumn': 'Supprimer la colonne',
    'table.alignLeft': 'Aligner la colonne à gauche',
    'table.alignCenter': 'Centrer la colonne',
    'table.alignRight': 'Aligner la colonne à droite',
  },
  de: {
    'common.confirm': 'Bestätigen',
    'placeholder.text': 'Schreiben, oder „/“ für einen Titel, eine Liste, eine Tabelle…',
    'format.bold': 'Fett',
    'format.italic': 'Kursiv',
    'format.strikethrough': 'Durchgestrichen',
    'format.inlineCode': 'Code',
    'format.link': 'Link',
    'block.paragraph': 'Absatz',
    'block.heading1': 'Überschrift 1',
    'block.heading2': 'Überschrift 2',
    'block.heading3': 'Überschrift 3',
    'block.heading4': 'Überschrift 4',
    'block.heading5': 'Überschrift 5',
    'block.heading6': 'Überschrift 6',
    'block.quote': 'Zitat',
    'block.divider': 'Trennlinie',
    'block.bulletList': 'Aufzählung',
    'block.orderedList': 'Nummerierte Liste',
    'block.table': 'Tabelle',
    'block.codeBlock': 'Codeblock',
    'slashMenu.textGroup': 'Text',
    'slashMenu.listGroup': 'Listen',
    'slashMenu.advancedGroup': 'Erweitert',
    'slashMenu.text': 'Text',
    'slashMenu.bulletList': 'Aufzählung',
    'slashMenu.orderedList': 'Nummerierte Liste',
    'slashMenu.codeBlock': 'Code',
    'blockHandle.add': 'Block hinzufügen',
    'link.placeholder': 'Link einfügen…',
    'link.copy': 'Link kopieren',
    'link.edit': 'Link bearbeiten',
    'link.remove': 'Link entfernen',
    'table.addRow': 'Zeile hinzufügen',
    'table.addColumn': 'Spalte hinzufügen',
    'table.deleteRow': 'Zeile löschen',
    'table.deleteColumn': 'Spalte löschen',
    'table.alignLeft': 'Spalte links ausrichten',
    'table.alignCenter': 'Spalte zentrieren',
    'table.alignRight': 'Spalte rechts ausrichten',
  },
};

export interface WysiwygEditor {
  /** Its text now, in Markdown. */
  markdown(): string;
  /** Replaces its text. */
  setMarkdown(markdown: string): void;
  destroy(): Promise<void>;
}

/** Makes the editor in `root`, with `markdown`, calling `onChange` with the text after each change. */
export async function createWysiwygEditor(root: HTMLElement, markdown: string, locale: Locale, label: string, onChange: (markdown: string) => void): Promise<WysiwygEditor> {
  const crepe = new CrepeBuilder({ root, defaultValue: markdown, locale: LOCALES[locale] ?? {}, ariaLabel: label });
  crepe
    .addFeature(topBar)
    .addFeature(toolbar)
    .addFeature(blockEdit, { listGroup: { taskList: null } })
    .addFeature(linkTooltip)
    .addFeature(listItem)
    .addFeature(placeholder)
    .addFeature(table)
    .addFeature(cursor);
  crepe.on((listener) => listener.markdownUpdated((_ctx, updated) => onChange(updated)));
  await crepe.create();
  return {
    markdown: () => crepe.getMarkdown(),
    setMarkdown: (text) => void crepe.setMarkdown(text),
    destroy: async () => void (await crepe.destroy()),
  };
}
