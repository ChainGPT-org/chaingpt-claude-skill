/**
 * Thin wrapper around the `solc` package (already a transitive dep of
 * @chaingpt/smartcontractgenerator). Provides a single compile() entry that
 * takes a Solidity source string and returns bytecode + ABI for the named
 * contract.
 */
import { execFile } from 'node:child_process';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
// solc has no ESM build; load via CJS interop
const solc = require('solc');
export const MAX_SOURCE_BYTES = 1024 * 1024;
// The compiler runs in a process of its own: other tools keep answering meanwhile, and it can be stopped. It gets none of
// this server's environment (API keys). Its memory is limited too.
const CHILD = "let s = ''; process.stdin.setEncoding('utf8').on('data', d => { s += d; }).on('end', () => process.stdout.write(require(process.argv[1]).compile(s)));";
// One compiler at a time, so many calls at once can't take 1 GiB each. Its time counts from its own turn.
let previous = Promise.resolve();
function runSolc(input, timeoutMs, maxMemoryPages) {
    const run = previous.then(() => startSolc(input, timeoutMs, maxMemoryPages));
    previous = run.catch(() => undefined);
    return run;
}
function startSolc(input, timeoutMs, maxMemoryPages) {
    return new Promise((resolve, reject) => {
        const child = execFile(process.execPath, ['--max-old-space-size=512', `--wasm-max-mem-pages=${maxMemoryPages}`, '-e', CHILD, require.resolve('solc')], {
            timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024,
            env: { ELECTRON_RUN_AS_NODE: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
        }, (e, out) => {
            if (!e)
                resolve(out);
            else
                reject(new Error(e.killed && e.signal === 'SIGKILL' ? `Solidity compiler stopped after ${timeoutMs / 1000} s.` : 'Solidity compiler stopped early (too much memory or output).'));
        });
        child.stdin.on('error', () => undefined); // a compiler that is already gone is reported above
        child.stdin.end(input);
    });
}
export async function compileSolidity(source, opts = {}) {
    if (Buffer.byteLength(source) > MAX_SOURCE_BYTES)
        throw new Error(`The source is larger than ${MAX_SOURCE_BYTES} bytes.`);
    const runs = opts.optimizerRuns ?? 200;
    if (!Number.isInteger(runs) || runs < 0 || runs > 2 ** 32 - 1)
        throw new Error('optimizerRuns must be a whole number from 0 to 4294967295.');
    const fileName = opts.fileName ?? 'Contract.sol';
    const input = {
        language: 'Solidity',
        sources: { [fileName]: { content: source } },
        settings: {
            optimizer: { enabled: true, runs },
            ...(opts.evmVersion ? { evmVersion: opts.evmVersion } : {}),
            outputSelection: {
                '*': { '*': ['abi', 'evm.bytecode.object'] },
            },
        },
    };
    const raw = await runSolc(JSON.stringify(input), opts.timeoutMs ?? 60_000, opts.maxMemoryPages ?? 16_384);
    const output = JSON.parse(raw);
    const errors = [];
    const warnings = [];
    for (const msg of output.errors ?? []) {
        if (msg.severity === 'error')
            errors.push(msg.formattedMessage ?? msg.message);
        else
            warnings.push(msg.formattedMessage ?? msg.message);
    }
    if (errors.length > 0) {
        const err = new Error(`Solidity compilation failed:\n${errors.join('\n')}`);
        err.errors = errors;
        err.warnings = warnings;
        throw err;
    }
    // Pick the contract: explicit name if given, else the last defined
    const fileContracts = output.contracts?.[fileName] ?? {};
    const names = Object.keys(fileContracts);
    if (names.length === 0) {
        throw new Error(`Compilation produced no contracts for ${fileName}.`);
    }
    // If contractName is explicitly provided, FAIL FAST when it's not found.
    // Silently falling back to "last defined" risks deploying unintended bytecode.
    if (opts.contractName !== undefined && !names.includes(opts.contractName)) {
        throw new Error(`contractName "${opts.contractName}" not found in ${fileName}. ` +
            `Available: ${names.join(', ')}.`);
    }
    const pickName = opts.contractName ?? names[names.length - 1];
    const c = fileContracts[pickName];
    const bytecode = `0x${c.evm.bytecode.object}`;
    return {
        bytecode,
        abi: c.abi,
        warnings,
        errors,
        contractName: pickName,
        solcVersion: solc.version(),
    };
}
