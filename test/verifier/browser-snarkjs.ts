// snarkjs's prebuilt browser script, evaluated the way a page evaluates it (`<script src="snarkjs.min.js">`): it defines the
// global `snarkjs`. The open verifier's tests run its checks against exactly this file, not against the Node build of snarkjs.
import script from '../../node_modules/snarkjs/build/snarkjs.min.js?raw';
import type { Snarkjs } from '../../verifier/snark';

export const browserSnarkjs: Snarkjs = new Function(`${script}\nreturn snarkjs;`)() as Snarkjs;
