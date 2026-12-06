/**
 * The templates of the columns of the UDA export, of the ranking of the live page and of the results page: the very
 * module of the server (it imports nothing), so both read and evaluate them the same way.
 */
export {
  DISPLAY_VARIABLES,
  RANKING_HEADER_VARIABLES,
  LIVE_VARIABLES,
  MAX_UDA_COLUMNS,
  parseTemplate,
  renderTemplate,
  templateVariables,
  TemplateError,
  type Template,
  type Value,
} from '../../backend/src/services/udaTemplate';
