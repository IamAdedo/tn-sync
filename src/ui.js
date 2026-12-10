const colorEnabled = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

function paint(code, text) {
  return colorEnabled ? `\u001b[${code}m${text}\u001b[0m` : text;
}

export const color = {
  bold: (text) => paint('1', text),
  dim: (text) => paint('2', text),
  red: (text) => paint('31', text),
  green: (text) => paint('32', text),
  yellow: (text) => paint('33', text),
  cyan: (text) => paint('36', text),
  magenta: (text) => paint('35', text),
};

function tag(name, colorFn) {
  return colorFn(`[${name}]`);
}

export const ui = {
  info(message) {
    console.log(message);
  },
  success(message) {
    console.log(`${color.green('OK')} ${message}`);
  },
  warn(message) {
    console.error(`${color.yellow('WARN')} ${message}`);
  },
  error(message) {
    console.error(`${color.red('ERROR')} ${message}`);
  },
  skip(message) {
    console.log(`${color.dim('SKIP')} ${message}`);
  },
  gitea(message) {
    console.log(`${tag('GITEA', color.magenta)} ${message}`);
  },
  github(message) {
    console.log(`${tag('GITHUB', color.cyan)} ${message}`);
  },
  mirror(message) {
    console.log(`${tag('MIRROR', color.cyan)} ${message}`);
  },
  dry(message) {
    console.log(`${color.dim('[dry-run]')} ${message}`);
  },
};
