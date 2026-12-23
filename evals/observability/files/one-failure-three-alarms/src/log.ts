type Fields = Record<string, unknown>;

const write = (level: string, message: string, fields: Fields) =>
  console.log(JSON.stringify({ level, message, ...fields }));

export const log = {
  info: (message: string, fields: Fields = {}) => write("info", message, fields),
  error: (message: string, fields: Fields = {}) => write("error", message, fields),
};
