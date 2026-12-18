export const fields = [
  ['voronoi-diagram',0,-1,1,-1,1,['T']],
  ['kelvin-wake',1,-40,0,0,0,[]],
  ['kelvin-wake',0,-40,4,-14.7,14.7,[]],
  ['underwater-caustics',0,-3,3,-4,0.6,['T']],
  ['joukowsky-airfoil',0,-3,3,-1.7,1.7,['a','c_x','c_y']],
  ['lagrange-points',0,-1.35,1.65,-1.35,1.25,['m_e']],
  ['exoplanet-transit',5,-5,15,0,0,[]],
];

export function snapshots() {
  return [0,2.75,5.54,0.5].map((T,i) => {
    const a = [0.14,0.01,0.22,-0.04][i], c_x = -0.1, c_y = 0.1;
    const R = Math.sqrt((1-c_x)**2+c_y**2), m_e = [0.9,1.2,2,0.4][i];
    return {x:0,y:0,T,k_0:1/[0.8,1,1.1,0.7][i]**2,a,c_x,c_y,R,
      Gamma:4*Math.PI*R*Math.sin(a+Math.asin(c_y/R)),
      m_e,b:m_e/(100+m_e),omega:Math.sqrt(100+m_e),c:5,x_1:-5,y_p:0.3*3};
  });
}
