export const scienceTemplates = {
  '平面几何': {
    objects: [
      {kind:'circle',center:[0,0],radius:3},
      {kind:'line',from:[-3,0],to:[0,3]}, {kind:'line',from:[0,3],to:[3,0]}, {kind:'line',from:[-3,0],to:[3,0]},
      {kind:'point',at:[-3,0],label:'A'}, {kind:'point',at:[3,0],label:'B'}, {kind:'point',at:[0,3],label:'C'},
    ],
    solution:[{kind:'line',from:[0,0],to:[0,3]}, {kind:'point',at:[0,0],label:'O'}],
  },
  '函数图像': {axes:true,objects:[{kind:'function',expr:'x^2/3-2'}]},
  '物理受力': {
    objects: [
      {kind:'line',from:[-5,-1],to:[5,-1]}, {kind:'line',from:[-2,-1],to:[-2,1]},
      {kind:'line',from:[2,-1],to:[2,1]}, {kind:'line',from:[-2,1],to:[2,1]},
      {kind:'force',from:[0,0],to:[4,0],label:'F'},
    ],
    solution:[{kind:'force',from:[0,0],to:[0,-3],label:'G'}, {kind:'force',from:[0,0],to:[0,3],label:'N'}],
  },
  '简单电路': {objects:[
    {kind:'circuit',from:[-4,2],to:[4,2],component:'lamp',label:'L'},
    {kind:'circuit',from:[-4,2],to:[-4,-2],component:'wire'},
    {kind:'circuit',from:[4,2],to:[4,-2],component:'switch',label:'S'},
    {kind:'circuit',from:[-4,-2],to:[4,-2],component:'cell'},
  ]},
  '化学结构': {objects:[
    {kind:'line',from:[0,1],to:[-2.37,-0.84]}, {kind:'line',from:[0,1],to:[2.37,-0.84]},
    {kind:'atom',at:[0,1],label:'O'}, {kind:'atom',at:[-2.37,-0.84],label:'H'}, {kind:'atom',at:[2.37,-0.84],label:'H'},
  ]},
};
