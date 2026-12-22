// In restricted Windows sessions libuv can fail to read the account name.
// tsx needs it for its per-user cache directory before a test worker starts.
// Preload this same fallback in Node children, including workers with their
// own execArgv. Leave all other platforms and lookup errors alone.
const os = require('node:os');
if (process.platform === 'win32' && process.env.USERNAME) {
  try {
    os.userInfo();
  } catch (error) {
    if (
      error.info?.syscall !== 'uv_os_get_passwd' ||
      error.info.code !== 'ENOMEM'
    ) throw error;

    const username = process.env.USERNAME;
    os.userInfo = (options) => {
      const encode = (s) => options?.encoding === 'buffer' ? Buffer.from(s) : s;
      return {
        username: encode(username),
        homedir: encode(os.homedir()),
        uid: -1,
        gid: -1,
        shell: null,
      };
    };
    require('node:module').syncBuiltinESMExports();
    const preload = '--require="' + __filename.replaceAll('\\', '/') + '"';
    const options = process.env.NODE_OPTIONS ?? '';
    if (!options.includes(preload))
      process.env.NODE_OPTIONS = (options + ' ' + preload).trim();
  }
}
