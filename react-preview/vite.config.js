import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';

// A separate entry alias and output directory, not a switch in the deployed app.
export default defineConfig(({mode})=>{
  const lab=mode==='local-lab';
  return {
    resolve:{alias:{'@locker-shell':fileURLToPath(new URL(lab?'./GroupLab.jsx':'./ServiceShell.jsx',import.meta.url))}},
    define:{__LOCKER_LOCAL_LAB__:JSON.stringify(lab)},
    build:{outDir:lab?'dist-lab':'dist',emptyOutDir:true},
  };
});
