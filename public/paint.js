/*
 * The paint is still wet.
 *
 * Every painting on the page is redrawn in WebGL2 each frame:
 *  - a small fluid simulation carries a displacement map, so the pointer (or a
 *    scroll) smears the picture and it slowly heals;
 *  - brushstrokes flow along their own direction, read from the image itself;
 *  - the title is a distance field rendered as thick, dripping gloss paint.
 *
 * One GL context draws everything; results are copied into a plain 2D canvas
 * inside each scene so pictures stay locked to the page while scrolling.
 * Only the title picture and the last one are wet. In between, each picture has
 * its own trick: a thousand tiles, an endless staircase, a lantern, and strings.
 * Without WebGL2, or with reduced motion, the ordinary page is left as it is.
 */
(() => {
  const root = document.documentElement;
  const bail = () => root.classList.remove("wet");
  if (!root.classList.contains("wet")) return;

  const glCanvas = document.createElement("canvas");
  const gl = glCanvas.getContext("webgl2", {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: true,
    powerPreference: "high-performance",
  });
  if (!gl || !(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))) {
    return bail();
  }

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (t) => t * t * (3 - 2 * t);
  const range = (v, a, b) => clamp((v - a) / (b - a));

  /* ---------------------------------------------------------------- art */

  const gauss = (x, y, cx, cy, rx, ry) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);
  const step = (a, b, v) => ease(range(v, a, b));

  // vortices: [x, y, radius, spin]. mask: where strokes may travel (0..1).
  // focus: crop position, wide screens; pan: horizontal crop travel, tall screens.
  const ART = {
    "glass-cello": {
      fx: "wet", kind: 0, focus: [0.5, 0.35], pan: [0.78, 0.84], amp: 0.03, speed: 0.13,
      drift: (x, y) => [x - 0.72, (y - 0.42) * 0.8],
      mask: (x, y, r, g, b) =>
        clamp((r - Math.max(g, b)) / 70) * Math.max(step(0.77, 0.86, x), step(0.6, 0.72, y)) *
        (1 - gauss(x, y, 0.665, 0.55, 0.08, 0.2)),
    },
    "nine-hundred": {
      fx: "tiles", kind: 1, focus: [0.5, 0.4], pan: [0.5, 0.5], amp: 0.05, speed: 0.16,
      vortices: [
        [0.09, 0.13, 0.12, 1], [0.195, 0.3, 0.08, -1], [0.327, 0.345, 0.07, 1], [0.32, 0.12, 0.14, -1],
        [0.59, 0.09, 0.08, 1], [0.66, 0.22, 0.08, -1], [0.7, 0.085, 0.06, 1], [0.76, 0.36, 0.07, 1],
        [0.94, 0.24, 0.08, -1], [0.835, 0.15, 0.13, 1], [0.505, 0.72, 0.24, 1],
      ],
      mask: (x, y) => {
        const sky = step(0.47, 0.36, y) * (1 - step(0.07, 0.1, 0.17 - Math.abs(x - 0.505)) * step(0.11, 0.16, y));
        const floor = gauss(x, y, 0.505, 0.75, 0.2, 0.13) * (1 - step(0.1, 0.13, 0.24 - Math.abs(x - 0.505)) * step(0.82, 0.76, y));
        return Math.max(sky, floor);
      },
    },
    "staircase": {
      fx: "endless", kind: 2, focus: [0.5, 0.5], pan: [0.5, 0.5], amp: 0.055, speed: 0.13,
      vortices: [[0.56, 0.135, 0.5, 1]],
      mask: (x, y) => step(0.34, 0.2, y) * (1 - gauss(x, y, 0.487, 0.29, 0.1, 0.07)) * (1 - gauss(x, y, 0.87, 0.28, 0.1, 0.09)),
    },
    "museum": {
      fx: "lantern", kind: 4, focus: [0.5, 0.35], pan: [0.45, 0.62], amp: 0, speed: 0.1,
      mask: () => 0,
    },
    "kitchen": {
      fx: "strings", kind: 3, focus: [0.5, 0.4], pan: [0.12, 0.85], amp: 0, speed: 0.1,
      mask: () => 0,
    },
    "last-sky": {
      fx: "wet", calmOnPhones: true, kind: 5, focus: [0.5, 0.75], pan: [0.2, 0.7], amp: 0.05, speed: 0.13,
      vortices: [[0.36, 0.42, 0.3, -1], [0.78, 0.45, 0.2, 1], [0.1, 0.62, 0.16, 1]],
      drift: () => [0.55, -0.25],
      mask: (x, y) => step(0.74, 0.62, y),
    },
  };

  /* ------------------------------------------------------------ shaders */

  const QUAD = `#version 300 es
  out vec2 uv;
  void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`;

  const HEAD = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 uv; out vec4 o;
  uniform float asp, dt; uniform vec2 texel;`;

  const ADVECT = HEAD + `
  uniform sampler2D vel; uniform vec2 a, b, force; uniform float radius, scroll, time;
  float seg(vec2 p, vec2 s, vec2 e){ vec2 d=e-s; float h=clamp(dot(p-s,d)/max(dot(d,d),1e-6),0.,1.); return length(p-s-d*h); }
  void main(){
    vec2 k=vec2(asp,1.); vec2 v=texture(vel,uv).xy;
    v=texture(vel,uv-v*dt/k).xy*exp(-dt*1.4);
    float d=seg(uv*k,a*k,b*k);
    v+=force*exp(-d*d/(radius*radius));
    float n=sin(uv.x*17.+time*.7)*sin(uv.x*7.3-time*.4+uv.y*5.);
    v.y+=scroll*(.35+.65*n);
    vec2 m=smoothstep(vec2(0.),vec2(.04),uv)*smoothstep(vec2(0.),vec2(.04),1.-uv);
    o=vec4(clamp(v,-4.,4.)*m.x*m.y,0.,1.);
  }`;

  const DIVERGE = HEAD + `
  uniform sampler2D vel;
  void main(){
    float l=texture(vel,uv-vec2(texel.x,0.)).x, r=texture(vel,uv+vec2(texel.x,0.)).x;
    float t=texture(vel,uv-vec2(0.,texel.y)).y, b=texture(vel,uv+vec2(0.,texel.y)).y;
    o=vec4(.5*(r-l+b-t),0.,0.,1.);
  }`;

  const PRESSURE = HEAD + `
  uniform sampler2D prs, div;
  void main(){
    float s=texture(prs,uv-vec2(texel.x,0.)).x+texture(prs,uv+vec2(texel.x,0.)).x
           +texture(prs,uv-vec2(0.,texel.y)).x+texture(prs,uv+vec2(0.,texel.y)).x;
    o=vec4((s-texture(div,uv).x)*.25,0.,0.,1.);
  }`;

  const PROJECT = HEAD + `
  uniform sampler2D prs, vel;
  void main(){
    vec2 g=.5*vec2(texture(prs,uv+vec2(texel.x,0.)).x-texture(prs,uv-vec2(texel.x,0.)).x,
                   texture(prs,uv+vec2(0.,texel.y)).x-texture(prs,uv-vec2(0.,texel.y)).x);
    o=vec4(texture(vel,uv).xy-g,0.,1.);
  }`;

  // xy: how far the paint here has travelled. z: thrown paint. w: its colour.
  const CARRY = HEAD + `
  uniform sampler2D vel, map; uniform vec4 blob; uniform float hue, seed;
  void main(){
    vec2 k=vec2(asp,1.); vec2 v=texture(vel,uv).xy;
    vec4 m=texture(map,uv-v*dt/k);
    m.xy=(m.xy-v*dt)*exp(-dt*.55);
    m.z*=exp(-dt*.22);
    if(blob.z>0.){
      vec2 q=uv*k-blob.xy*k; float an=atan(q.y,q.x);
      float r=blob.z*(1.+.22*sin(an*5.+seed)+.16*sin(an*9.-seed*2.)+.1*sin(an*17.+seed*3.));
      float s=1.-smoothstep(r*.75,r,length(q));
      for(int i=0;i<9;i++){
        float f=float(i)+seed; float A=f*2.4+sin(f*7.); float R=blob.z*(1.25+1.5*fract(sin(f*12.9)*43758.5));
        float c=blob.z*(.07+.17*fract(sin(f*78.2)*43758.5));
        s=max(s,1.-smoothstep(c*.7,c,length(q-R*vec2(cos(A),sin(A)))));
      }
      if(s>.02) m.w=mix(m.w,hue,step(m.z,s)); m.z=max(m.z,s);
    }
    o=m;
  }`;

  const PAINT = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 uv; out vec4 o;
  uniform sampler2D art, flow, map, word, skin;
  uniform vec4 crop; uniform vec2 px, light;
  uniform float asp, time, amp, speed, edge, drip, lit, sweep;
  uniform int kind, drips; uniform vec4 wordBox; uniform float wordUnit, melt, birth;
  uniform vec4 drop[12];

  float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
  float hash2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+7.1; a*=.5; } return s; }
  float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
  float luma(vec3 c){ return dot(c,vec3(.3,.59,.11)); }
  vec2 fold(vec2 p){ return 1.-abs(1.-mod(p,2.)); }

  vec2 place(vec2 s){
    vec2 i=crop.xy+s*crop.zw;
    if(kind==0) i+=vec2(sin(i.y*9.+time*.7),cos(i.x*8.+time*.55))*.0022;
    if(kind==3){ float w=smoothstep(.42,.6,i.x); i.x+=w*sin(time*1.5+i.x*5.)*.0035*smoothstep(.9,.2,i.y); }
    if(kind==2||kind==5){ float sea=kind==2?smoothstep(.5,.6,i.y)*(1.-smoothstep(.22,.32,abs(i.x-.5))):smoothstep(.77,.84,i.y)*smoothstep(.45,.62,i.x);
      i.x+=sea*sin(i.y*190.+time*1.7+sin(i.x*24.))*.0016; }
    return i;
  }
  vec3 look(vec2 s, vec2 f, float p0, float p1, float w){
    vec2 i=place(s);
    return mix(texture(art,fold(i+f*p0)).rgb,texture(art,fold(i+f*p1)).rgb,w);
  }

  /* --- the edge of the pour: a sheet with fingers of paint running off it --- */
  float curtain(vec2 p){
    float d=p.y-edge-.012*sin(p.x*5.+1.)-.008*sin(p.x*13.);
    float c=floor(p.x/.075);
    for(float k=-1.;k<=1.;k++){
      float i=c+k, h=hash(i+3.), g=hash(i+41.); if(h<.3) continue;
      float x=(i+.5+(g-.5)*.55)*.075, r=.006+.012*g;
      float l=(.02+.1*h*h)*drip*(.85+.15*sin(time*.5+i));
      float y=clamp(p.y,edge-.05,edge+l);
      float b=r*(1.+.5*smoothstep(edge,edge+l,p.y));
      d=smin(d,length(p-vec2(x,y))-b,.035);
    }
    return d;
  }
  /* --- seven loaded brushstrokes, side to side, the hairs running dry at the ends --- */
  float brushed(vec2 p){
    float d=1.;
    for(float i=0.;i<7.;i++){
      float t=clamp(sweep*3.4-i*.4,0.,1.); if(t<=0.) continue; t=1.-(1.-t)*(1.-t);
      float x=mod(i,2.)<.5?p.x:asp-p.x;
      float y=p.y-(.055+i*.135)-.025*sin(x*2.2+i*2.)+(x/asp-.5)*.03;
      float hair=noise(vec2(p.y*170.,i*9.))*.6+noise(vec2(p.y*420.,x*2.))*.4;
      float front=t*(asp+.75)-.35;
      float b=max(abs(y)-.088-.012*noise(vec2(x*9.,i)),x-front+hair*.3);
      d=min(d,max(b,-x-.02+hair*.03));
    }
    return d;
  }
  float outline(vec2 p){ return sweep>=0.?brushed(p):curtain(p); }

  /* --- the word --- */
  float letters(vec2 p){
    float run=melt*melt;
    float sag=run*(.25+.75*noise(vec2(p.x*9.,1.)))*.34;
    vec2 q=p; q.y-=sag*smoothstep(wordBox.y+wordBox.w*.15,wordBox.y+wordBox.w,p.y);
    q+=vec2(sin(p.y*21.+time*.9),cos(p.x*17.+time*.8))*.0016;
    vec2 t=(q-wordBox.xy)/wordBox.zw, c=clamp(t,0.,1.);
    float d=texture(word,c).r*wordUnit+length((t-c)*wordBox.zw);
    d+=(1.-birth)*(.05+.05*noise(p*9.));
    for(int i=0;i<drips;i++){
      vec4 a=drop[i]; if(abs(p.x-a.x)>.09) continue;
      float y0=a.y-.02+run*(.25+.75*noise(vec2(a.x*9.,1.)))*.34;
      float y=clamp(p.y,y0,max(y0,a.y+a.w));
      float b=a.z*(.72+.75*smoothstep(a.y+a.w*.45,a.y+a.w,p.y));
      d=smin(d,length(p-vec2(a.x+.0025*sin(p.y*20.+a.x*90.),y))-b*birth+(1.-birth)*.02,.022);
    }
    return d;
  }
  float dome(float d){ float R=.03; float x=clamp(-d/R,0.,1.); return R*.85*sqrt(max(1.-(1.-x)*(1.-x),0.)); }

  vec3 pigment(float h){
    h=mod(h,5.);
    if(h<.5) return vec3(.93,.16,.07); if(h<1.5) return vec3(1.,.74,.08);
    if(h<2.5) return vec3(.05,.24,.8); if(h<3.5) return vec3(.95,.2,.5); return vec3(.02,.62,.58);
  }

  void main(){
    vec2 s=vec2(uv.x,1.-uv.y), k=vec2(asp,1.), p=s*k;
    vec4 m=texture(map,s);
    float cut=edge>1.5?-1.:outline(p+m.xy*.25);
    float cover=1.-smoothstep(-px.y,px.y,cut);
    float wd=1., wordA=0.;
    if(drips>0 && p.y>wordBox.y-.12 && p.y<wordBox.y+wordBox.w+.9 && p.x>wordBox.x-.1 && p.x<wordBox.x+wordBox.z+.1)
      wd=letters(p+m.xy*.45);
    wordA=1.-smoothstep(-px.y,px.y,wd);
    if(cover+wordA<=0.){ o=vec4(0.); return; }

    /* painting: strokes travel along the flow map, two phases blended */
    vec2 at=s+m.xy/k, i0=place(at);
    vec2 f=(texture(flow,fold(i0)).xy*2.-254./255.)*amp;
    float ph=fract(time*speed+noise(i0*3.)*.35), p0=.5-ph, ph2=fract(ph+.5), p1=.5-ph2, w=abs(ph-.5)*2.;
    vec2 e=px*1.3;
    vec4 mx=texture(map,s+vec2(e.x,0.)), my=texture(map,s+vec2(0.,e.y));
    vec3 c =look(at,f,p0,p1,w);
    vec3 cx=look(s+vec2(e.x,0.)+mx.xy/k,f,p0,p1,w);
    vec3 cy=look(s+vec2(0.,e.y)+my.xy/k,f,p0,p1,w);

    float h0=luma(c)*.9+smoothstep(.1,.6,m.z), hx=luma(cx)*.9+smoothstep(.1,.6,mx.z), hy=luma(cy)*.9+smoothstep(.1,.6,my.z);
    vec2 g=vec2(hx-h0,hy-h0);
    float smear=clamp(length(m.xy)*7.,0.,1.);
    vec3 n=normalize(vec3(-g*(2.4+smear*2.),1.));

    float thrown=smoothstep(.2,.34,m.z);
    vec3 dye=pigment(floor(m.w+.5));
    dye*=.82+.36*fbm(p*vec2(60.,14.)+m.xy*40.);
    c=mix(c,dye,thrown);

    /* a lamp that follows the pointer */
    vec3 L=normalize(vec3((light-s)*k,.42)), L0=normalize(vec3(-.4,-.7,.8));
    float fall=lit/(1.+7.*dot((light-s)*k,(light-s)*k));
    c*=1.+(dot(n,L)-L.z)*1.1*fall+(dot(n,L0)-L0.z)*.35;
    float sp=pow(max(dot(n,normalize(L+vec3(0,0,1))),0.),70.)*smoothstep(.02,.16,length(g))*fall;
    c+=vec3(1.,.93,.8)*sp*(.35+.5*smear+.6*thrown);
    c*=1.+.16*fall;

    /* each picture keeps its own weather */
    vec2 i=i0;
    if(kind==0){
      vec2 r=i-vec2(.79,-.16); float a=atan(r.x,r.y);
      float ray=smoothstep(.42,.8,noise(vec2(a*15.+time*.12,time*.1))*.65+noise(vec2(a*37.-time*.2,3.))*.45);
      c+=vec3(.42,.56,.58)*ray*exp(-length(r)*2.1)*.62*smoothstep(.95,.2,abs(a+.12));
      for(float j=0.;j<3.;j++){
        vec2 q=(p+vec2(sin(time*.3+p.y*3.+j)*.02,time*(.012+.012*j)))*(9.+j*7.); vec2 id=floor(q), z=fract(q)-.5;
        float r1=hash2(id+j*17.); z+=(vec2(hash2(id+5.),hash2(id+9.))-.5)*.6;
        c+=vec3(.75,.85,.8)*step(.8,r1)*smoothstep(.075,.0,length(z))*(.25+.35*sin(time*1.3+r1*60.));
      }
    }
    if(kind==2||kind==5){
      float col=kind==2?exp(-pow((i.x-.69)/.03,2.))*smoothstep(.33,.36,i.y)*(1.-smoothstep(.43,.46,i.y))
                       :exp(-pow((i.x-.72)/.11,2.))*smoothstep(.765,.8,i.y);
      c+=vec3(1.,.72,.3)*col*pow(noise(vec2(i.x*70.,i.y*240.-time*1.6)),5.)*1.7;
    }
    if(kind==3){
      for(int j=0;j<2;j++){
        vec2 b=j==0?vec2(.178,.755):vec2(.405,.765); float y=b.y-i.y; if(y<0.||y>.62) continue;
        float x=i.x-b.x-.03*sin(y*13.-time*.9+float(j)*2.)*smoothstep(0.,.3,y)+(j==0?y*.12:-y*.05);
        float wdt=.012+y*.1;
        float st=exp(-x*x/(wdt*wdt))*smoothstep(0.,.06,y)*smoothstep(.62,.1,y);
        st*=smoothstep(.32,.78,fbm(vec2(i.x*15.,i.y*8.+time*.55)+fbm(i*9.+time*.2)*1.6));
        c=mix(c,vec3(.93,.9,.84),st*.62);
      }
      float beam=smoothstep(.5,.0,abs(i.y-.2-i.x*.75))*smoothstep(.75,.0,i.x);
      vec2 q=i*vec2(46.,27.)+vec2(sin(time*.2)*2.,time*.25); vec2 id=floor(q);
      c+=vec3(1.,.85,.55)*beam*step(.86,hash2(id))*smoothstep(.13,0.,length(fract(q)-.5-(hash2(id+3.)-.5)*.5))*(.4+.4*sin(time+hash2(id)*30.));
      c+=vec3(1.,.8,.45)*beam*.07;
    }
    if(kind==4){
      float warm=smoothstep(.12,.45,c.r-c.b)*smoothstep(.41,.46,i.x)*(1.-smoothstep(.76,.79,i.x))*smoothstep(.14,.2,i.y)*(1.-smoothstep(.72,.78,i.y))*smoothstep(.25,.4,c.g/max(c.r,.01));
      c*=1.+warm*(.35+.55*noise(vec2(i.x*9.,floor(i.y*5.)+time*1.1)));
      c+=vec3(1.,.55,.16)*exp(-dot((i-vec2(.6,.42))*vec2(1.,1.1),(i-vec2(.6,.42))*vec2(1.,1.1))*9.)*(.09+.05*sin(time*.9)+.03*sin(time*2.3));
      for(float j=0.;j<2.;j++){
        vec2 q=vec2(i.x*(15.+j*9.)+sin(i.y*9.+time*.4+j)*.6,i.y*(11.+j*7.)+time*(.35+.2*j)); vec2 id=floor(q); float r1=hash2(id+j*31.);
        vec2 z=fract(q)-.5+(vec2(hash2(id+2.),hash2(id+7.))-.5)*.5;
        c+=vec3(1.,.62,.2)*step(.72,r1)*smoothstep(.09,0.,length(z))*(.5+.5*sin(time*2.+r1*50.))*smoothstep(.42,.1,distance(i,vec2(.62,.36)));
      }
    }

    /* lip of the pour */
    if(cut>-.02){
      float R=.016, d=clamp(-cut/R,0.,1.); vec2 dg=vec2(outline(p+vec2(.002,0.))-cut,outline(p+vec2(0.,.002))-cut)/.002;
      vec3 ln=normalize(vec3(dg*(1.-d)*1.1,.35+d));
      c*=mix(.62+.5*max(dot(ln,L0),0.),1.,d);
      c+=vec3(1.,.95,.85)*pow(max(dot(ln,normalize(L0+vec3(0,0,1))),0.),40.)*(1.-d)*.55;
    }
    vec3 rgb=c*cover; float al=cover;

    /* the word sits on top of everything, still running */
    if(drips>0 && wd<.12){
      float sh=smoothstep(.055,-.03,letters(p+m.xy*.45-vec2(.012,.022)));
      rgb*=1.-.62*sh*birth;
    }
    if(wordA>0.){
      float ee=.0022; vec2 q=p+m.xy*.45;
      float d0=dome(wd), dx=dome(letters(q+vec2(ee,0.)))-d0, dy=dome(letters(q+vec2(0.,ee)))-d0;
      vec2 sk=vec2(.08+q.x*.42,.06+q.y*.62)+vec2(time*.006,-melt*.12);
      sk+=(vec2(fbm(q*3.4+time*.05),fbm(q*3.4+9.-time*.04))-.5)*.34+m.xy*.4;
      vec2 sk2=vec2(1.)-abs(1.-mod(sk*vec2(1.,1./.66),2.)); sk2.y*=.66;
      vec3 a=texture(skin,sk2).rgb;
      vec2 te=vec2(.0016,0.); float l0=luma(a);
      vec2 tg=vec2(luma(texture(skin,sk2+te.xy).rgb)-l0,luma(texture(skin,sk2+te.yx).rgb)-l0);
      vec3 nn=normalize(vec3(-vec2(dx,dy)/ee-tg*.9,1.));
      a=pow(a,vec3(.82))*1.22; a=mix(vec3(luma(a)),a,1.18);
      float dif=max(dot(nn,L0),0.), fr=pow(1.-nn.z,2.5);
      vec3 col=a*(.42+.78*dif+.35*fall*max(dot(nn,L),0.));
      col+=pow(max(dot(nn,normalize(L0+vec3(0,0,1))),0.),90.)*vec3(1.,.97,.9)*.95;
      col+=pow(max(dot(nn,normalize(L+vec3(0,0,1))),0.),120.)*vec3(1.,.95,.85)*lit*.7;
      vec3 rf=reflect(vec3(0.,0.,-1.),nn);
      col+=vec3(.45,.62,.75)*fr*(.25+.55*smoothstep(-.1,.6,-rf.y));
      rgb=mix(rgb,col,wordA); al=max(al,wordA);
    }
    o=vec4(clamp(rgb,0.,1.),al);
  }`;

  const TRICK = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 uv; out vec4 o;
  uniform sampler2D src, art; uniform int trick, count;
  uniform float asp, ia, time, held, enter, lod; uniform vec4 crop; uniform vec2 px, light;
  uniform float pluck[48];
  const float PI=3.14159265;
  float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
  float luma(vec3 c){ return dot(c,vec3(.3,.59,.11)); }
  vec3 at(vec2 s){ return texture(src,vec2(s.x,1.-s.y)).rgb; }

  /* The opening in the staircase holds the whole picture, upside down, for ever. */
  const float S=.38; const vec2 C=vec2(.4965,.498);
  float side(vec2 p, vec2 a, vec2 b){ vec2 d=normalize(b-a); return d.x*(p.y-a.y)-d.y*(p.x-a.x); }
  float gap(vec2 i){
    vec2 p=i*vec2(1152.,864.);
    vec2 t=vec2(573.,283.), r=vec2(722.,420.), b=vec2(588.,578.), l=vec2(420.,408.);
    return min(min(side(p,t,r),side(p,r,b)),min(side(p,b,l),side(p,l,t)));
  }
  vec3 endless(vec2 s){
    float z=held*2.; float turn=(floor(z)+smoothstep(.2,1.,fract(z)))*PI;
    vec2 k=vec2(ia,1.), q=(crop.xy+s*crop.zw-C)*k*pow(S,z);
    float a=cos(turn), b=sin(turn); q=mat2(a,b,-b,a)*q;
    vec3 col=vec3(0.); float left=1.;
    for(int i=0;i<6;i++){
      vec2 p=q/k+C; float g=gap(p);
      vec3 c=textureLod(src,vec2(p.x,1.-p.y),max(0.,lod+(float(i)-z)*-log2(S))).rgb;
      float m=smoothstep(0.,7.,g);
      float wash=smoothstep(.12,.3,c.r-max(c.g,c.b))*step(p.y,.48);
      m*=1.-wash*.95;
      c*=1.-.45*smoothstep(-26.,0.,g)*(1.-m)*step(g,1.);
      col+=left*(1.-m)*c; left*=m;
      if(left<.01) break;
      q=-q/S;
    }
    return col;
  }

  /* A museum after closing time. */
  vec3 lantern(vec2 s){
    vec2 i=crop.xy+s*crop.zw;
    vec2 e=(i-vec2(.55,.5))/vec2(.46,.6); float dome=sqrt(max(0.,1.-dot(e,e)));
    vec2 t=s-(light-.5)*dome*vec2(.022,.03)*1.3;
    vec3 c=at(t); vec2 d=px*1.5; float l=luma(c);
    // past the top and bottom of the picture, its own dark background carries on
    float round_=i.y-.075*pow((i.x-.52)/.26,2.);
    float past=1.-smoothstep(0.,.07,round_)*(1.-smoothstep(.86,1.,i.y)); past*=step(1.001,crop.w);
    vec2 g=mat2(.8,.6,-.6,.8)*i;
    vec2 b=abs(fract(i*vec2(4.3,.5)+vec2(.13+i.y*.9,.2))*2.-1.), b2=abs(fract(g*vec2(3.1,.61)+vec2(.4,.7))*2.-1.);
    vec3 wall=mix(texture(art,vec2(.01+b.x*.1,.03+b.y*.94)).rgb,texture(art,vec2(.01+b2.x*.1,.03+b2.y*.94)).rgb,.5);
    wall*=mix(1.,.4,smoothstep(0.,.7,max(-i.y,i.y-1.)));
    c=mix(c,wall,past);
    vec3 n=normalize(vec3(-(luma(at(t+vec2(d.x,0.)))-l)*3.-e.x*.55*dome,-(luma(at(t+vec2(0.,d.y)))-l)*3.-e.y*.55*dome,1.));
    n=normalize(mix(n,vec3(0.,0.,1.),past));
    vec2 v=(light-s)*vec2(asp,1.); float r2=dot(v,v);
    float glow=max(dot(n,normalize(vec3(v,.26))),0.)/(1.+r2*17.)*(.94+.06*sin(time*9.)*sin(time*5.3));
    float room=smoothstep(.12,.4,c.r-c.b)*smoothstep(.40,.45,i.x)*(1.-smoothstep(.77,.81,i.x))*smoothstep(.13,.18,i.y)*(1.-smoothstep(.73,.79,i.y));
    float on=0., all=0.;
    for(float f=0.;f<3.;f++){
      float h=clamp((held-.1-f*.15)/.055,0.,1.);
      h*=h<1.?step(.42,hash(floor(time*22.)+f*7.)+h*.6):1.;
      float y=.665-f*.185; all+=h/3.;
      on+=h*(1.-smoothstep(.085,.115,abs(i.y-y)));
    }
    on=min(on,1.);
    vec3 dark=c*vec3(.028,.045,.07);
    vec3 col=dark+c*vec3(1.45,1.12,.74)*glow*1.35;
    col+=c*room*on*vec3(1.3,1.12,.9);
    vec2 w=(i-vec2(.6,.44))*vec2(ia,1.);
    col+=c*(1.-room)*vec3(1.,.62,.28)*all*exp(-dot(w,w)*7.)*.8;
    float dawn=smoothstep(.62,.85,held);
    col=mix(col,c*(.86+.5*glow),dawn);
    col+=vec3(1.,.74,.36)*exp(-r2*420.)*.55*(1.-dawn*.7);
    return col;
  }

  /* Every strip of the picture is a string. */
  vec3 strings(vec2 s){
    float n=float(count), X=s.x*n; vec3 col=vec3(.031,.059,.082); 
    float id=floor(X);
    for(float j=-1.;j<=1.;j++){
      float i=id+j; if(i<0.||i>=n) continue;
      float a=pluck[int(i)], f=34.-22.*i/n;
      float bend=sin(s.y*PI)*sin(time*f+i)+.35*sin(s.y*PI*3.)*sin(time*f*2.1+i);
      float move=a*bend*.85;
      float show=clamp(enter*.5+held*2.3-.38-.45*hash(i+2.),0.,1.); show=show*show*(3.-2.*show);
      float wide=mix(.035+.03*(1.-i/n),.53,show);
      float x=X-(i+.5)-move, edge=px.x*n;
      float in_=1.-smoothstep(wide-edge,wide+edge*.5,abs(x));
      if(in_<=0.) continue;
      vec3 pic=at(vec2((i+.5+x)/n,s.y));
      float round_=sqrt(max(0.,1.-pow(x/wide,2.)));
      vec3 gut=mix(vec3(.62,.42,.2),vec3(1.,.86,.56),round_)*(.35+.65*round_)+a*vec3(.5,.35,.15);
      vec3 c=mix(gut,pic,smoothstep(.1,.55,show));
      float loose=clamp(a*2.5,0.,1.);
      c*=mix(1.,.62+.5*round_,max(loose,1.-show)*step(.1,show));
      c+=vec3(1.,.8,.45)*a*.16*round_;
      col=mix(col,c,in_);
    }
    return col;
  }

  void main(){
    vec2 s=vec2(uv.x,1.-uv.y);
    vec3 c=trick==0?endless(s):trick==1?lantern(s):strings(s);
    o=vec4(clamp(c,0.,1.),1.);
  }`;

  const TILE_V = `#version 300 es
  precision highp float;
  uniform float asp, gather, let_go, keep; uniform vec2 grid; uniform int chosen; uniform bool one;
  out vec2 q; out vec2 size; flat out vec4 pick; out float shade; flat out float tone;
  float h(float n){ return fract(sin(n*91.345+4.1)*47453.545); }
  mat3 rot(vec3 a,float t){ float c=cos(t),s=sin(t),d=1.-c; return mat3(c+a.x*a.x*d,a.x*a.y*d+a.z*s,a.x*a.z*d-a.y*s,a.x*a.y*d-a.z*s,c+a.y*a.y*d,a.y*a.z*d+a.x*s,a.x*a.z*d+a.y*s,a.y*a.z*d-a.x*s,c+a.z*a.z*d); }
  void main(){
    int id=one?chosen:gl_InstanceID; float n=float(id);
    vec2 cell=vec2(asp,1.)/grid;
    vec2 slot=(vec2(float(id%int(grid.x)),float(id/int(grid.x)))+.5)*cell-vec2(asp,1.)*.5;
    float r1=h(n),r2=h(n+1000.),r3=h(n+2000.),r4=h(n+3000.);
    float a=clamp(gather*1.7-r1*.7,0.,1.); a=1.-pow(1.-a,3.);
    float f=one?0.:clamp(let_go*1.55-(r2*.4+.15*(.5-slot.y)),0.,1.4);
    float g=one?keep*keep*(3.-2.*keep):0.;
    vec3 from=vec3((r2-.5)*3.4*asp,-1.1-r3*2.2,(r4-.35)*1.5);
    vec3 pos=mix(from,vec3(slot,0.),a);
    pos.x+=(r3-.5)*f*.8; pos.y+=-f*.25*r1+f*f*2.6; pos.z+=f*(r4-.3)*1.1;
    pos=mix(pos,vec3(0.),g);
    vec2 corner=vec2(gl_VertexID&1,(gl_VertexID>>1)&1);
    size=mix(cell*(one?.96:.93),vec2(asp,1.),g);
    mat3 R=rot(normalize(vec3(r1-.5,r2-.5,r3-.5)+.001),(1.-a)*7.*(r4+.3)+f*6.*(r1-.4));
    vec3 v=pos+R*vec3((corner-.5)*size,0.);
    float w=max(1.-v.z*.6,.12);
    shade=mix(.45+.55*abs((R*vec3(0,0,1)).z),1.,g);
    q=corner; tone=r4; pick=vec4(floor(r1*5.999),r2,r3,.35+.5*r4);
    gl_Position=vec4(v.x/asp*2.,-v.y*2.,(one?-.5:-v.z*.3)*w,w);
    if(!one&&id==chosen) gl_Position=vec4(2.,2.,2.,1.);
  }`;

  const TILE_F = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 q; in vec2 size; flat in vec4 pick; in float shade; flat in float tone; out vec4 o;
  uniform sampler2D atlas, art; uniform bool one; uniform float ia, fade; uniform vec2 focus;
  void main(){
    vec3 c;
    if(one){
      float a=size.x/size.y; vec2 s=a>ia?vec2(1.,ia/a):vec2(a/ia,1.);
      c=texture(art,focus*(1.-s)+q*s).rgb;
    } else {
      vec2 s=vec2(pick.w), t=pick.yz*(1.-s)+q*s; if(tone>.5) t.x=1.-t.x;
      t=clamp(t,.01,.99);
      c=texture(atlas,(vec2(mod(pick.x,3.),floor(pick.x/3.))+t)/vec2(3.,2.)).rgb;
      float l=dot(c,vec3(.3,.59,.11)); c=mix(vec3(l),c,.7+.8*tone)*(1.05+.6*pick.y);
    }
    o=vec4(c*shade,1.)*fade;
  }`;

  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const loc = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(p, i).name.replace("[0]", "");
      loc[name] = gl.getUniformLocation(p, name);
    }
    return { p, loc };
  };

  let P;
  try {
    P = {
      advect: program(QUAD, ADVECT), diverge: program(QUAD, DIVERGE), pressure: program(QUAD, PRESSURE),
      project: program(QUAD, PROJECT), carry: program(QUAD, CARRY), paint: program(QUAD, PAINT),
      tile: program(TILE_V, TILE_F), trick: program(QUAD, TRICK),
    };
  } catch (error) {
    console.error("paint:", error);
    return bail();
  }
  gl.bindVertexArray(gl.createVertexArray());

  let U;
  const use = (prog) => { gl.useProgram(prog.p); U = prog.loc; };
  const tex = (name, unit, t) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(U[name], unit);
  };

  const texture = (filter = gl.LINEAR) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };

  const target = (w, h) => {
    const t = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, f, w, h };
  };
  // an ordinary colour buffer, for pictures that are painted first and then played with
  const picture = (w, h) => {
    const t = texture(gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  };
  const dry = target(1, 1);                          // "nothing has moved"
  const pair = (w, h) => ({ a: target(w, h), b: target(w, h), swap() { [this.a, this.b] = [this.b, this.a]; } });
  const free = (s) => s && [s.vel.a, s.vel.b, s.prs.a, s.prs.b, s.map.a, s.map.b, s.div].forEach((x) => {
    gl.deleteTexture(x.t);
    gl.deleteFramebuffer(x.f);
  });
  const blit = (to) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.f);
    gl.viewport(0, 0, to.w, to.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /* --------------------------------------------------- reading brushwork */

  // Finds stroke direction (structure tensor), then points each stroke the way
  // the painting's own swirls would carry it.
  const readFlow = (img, spec) => {
    const W = 480, H = 270, C = 4, w = W / C, h = Math.floor(H / C);
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.drawImage(img, 0, 0, W, H);
    const d = cx.getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) lum[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
    let xx = new Float32Array(w * h), yy = new Float32Array(w * h), xy = new Float32Array(w * h);
    for (let y = 1; y < h * C - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, gx = lum[i + 1] - lum[i - 1], gy = lum[i + W] - lum[i - W];
      const c = ((y / C) | 0) * w + ((x / C) | 0);
      xx[c] += gx * gx; yy[c] += gy * gy; xy[c] += gx * gy;
    }
    const blur = (s) => {
      const o = new Float32Array(s.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let sum = 0, n = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const X = x + i, Y = y + j;
          if (X >= 0 && Y >= 0 && X < w && Y < h) { sum += s[Y * w + X]; n++; }
        }
        o[y * w + x] = sum / n;
      }
      return o;
    };
    xx = blur(blur(xx)); yy = blur(blur(yy)); xy = blur(blur(xy));
    let fx = new Float32Array(w * h), fy = new Float32Array(w * h);
    const ia = img.naturalWidth / img.naturalHeight;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = y * w + x, u = (x + 0.5) / w, v = (y + 0.5) / h;
      const k = ((y * C + 2) * W + x * C + 2) * 4;
      const m = clamp(spec.mask(u, v, d[k], d[k + 1], d[k + 2]));
      let [gx, gy] = spec.drift ? spec.drift(u, v) : [0, 0];
      for (const [vx, vy, r, s] of spec.vortices || []) {
        const dx = (u - vx) * ia, dy = v - vy, q = Math.hypot(dx, dy) / (r * ia) + 1e-4;
        const pull = (s * Math.exp(-q * q * 1.2) * 2.4) / (q * r * ia + 0.02);
        gx += -dy * pull; gy += dx * pull;
      }
      const gl2 = Math.hypot(gx, gy) || 1;
      gx /= gl2; gy /= gl2;
      const a = 0.5 * Math.atan2(2 * xy[c], xx[c] - yy[c]) + Math.PI / 2;
      let tx = Math.cos(a), ty = Math.sin(a);
      const dot = tx * gx + ty * gy;
      if (dot < 0) { tx = -tx; ty = -ty; }
      const coh = (Math.hypot(xx[c] - yy[c], 2 * xy[c]) / (xx[c] + yy[c] + 1)) * clamp(Math.abs(dot) * 2);
      fx[c] = (gx + (tx - gx) * coh) * m / ia;
      fy[c] = (gy + (ty - gy) * coh) * m;
    }
    fx = blur(fx); fy = blur(fy);
    const out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = Math.round(127 + clamp(fx[i], -1, 1) * 127);
      out[i * 4 + 1] = Math.round(127 + clamp(fy[i], -1, 1) * 127);
      out[i * 4 + 3] = 255;
    }
    const t = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return t;
  };

  const loaded = {};
  const load = (name) => (loaded[name] ||= (async () => {
    const img = new Image();
    img.src = `/art/${name}.jpg`;
    await img.decode();
    const t = texture(gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { img, t, flow: readFlow(img, ART[name]), ia: img.naturalWidth / img.naturalHeight };
  })());

  let atlas = null;
  const buildAtlas = async () => {
    const all = await Promise.all(Object.keys(ART).map(load));
    const cv = document.createElement("canvas");
    cv.width = 1536; cv.height = 768;
    const cx = cv.getContext("2d");
    all.forEach((a, i) => cx.drawImage(a.img, (i % 3) * 512, ((i / 3) | 0) * 384, 512, 384));
    const t = texture(gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.generateMipmap(gl.TEXTURE_2D);
    atlas = t;
  };

  /* -------------------------------------------------------------- scenes */

  const wrap = (host, name, hero) => {
    const stage = document.createElement("div");
    stage.className = "stage";
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    stage.append(canvas, ...host.childNodes);
    host.append(stage);
    host.classList.add("scene", `fx-${ART[name].fx}`);
    return {
      host, stage, canvas, name, hero, spec: ART[name], cx: canvas.getContext("2d"),
      art: null, sim: null, born: 0, force: null, blob: null, w: 0, h: 0, thousand: ART[name].fx === "tiles",
      wet: ART[name].fx === "wet", buf: null, pluck: new Float32Array(48),
    };
  };

  const nameOf = (img) => img.getAttribute("src").split("/").pop().replace(".jpg", "");
  const scenes = [];
  const cover = document.querySelector(".cover");
  if (cover) scenes.push(wrap(cover, nameOf(cover.querySelector("img")), true));
  document.querySelectorAll(".manifesto figure").forEach((f) => {
    const s = wrap(f, nameOf(f.querySelector("img")), false);
    if (s.thousand) f.classList.add("thousand");
    scenes.push(s);
  });

  /* ---------------------------------------------------- the word as paint */

  const edt = (grid, w, h) => {
    const INF = 1e12, n = Math.max(w, h);
    const f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    const line = (off, stride, len) => {
      for (let q = 0; q < len; q++) f[q] = grid[off + q * stride];
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s;
        do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; grid[off + q * stride] = f[v[k]] + (q - v[k]) ** 2; }
    };
    for (let x = 0; x < w; x++) line(x, w, h);
    for (let y = 0; y < h; y++) line(y * w, 1, w);
  };

  let word = null;
  const makeWord = (scene) => {
    const el = scene.host.querySelector(".word");
    if (!el || !scene.h) return;
    const style = getComputedStyle(el), size = parseFloat(style.fontSize);
    const stage = scene.stage.getBoundingClientRect(), box = el.getBoundingClientRect();
    const S = 210, pad = 70, text = el.textContent.trim().toUpperCase();
    const cv = document.createElement("canvas");
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const font = `900 ${S}px Fraunces, "Times New Roman", serif`;
    cx.font = font;
    const gap = S * 0.035;
    const widths = [...text].map((c) => cx.measureText(c).width + gap);
    const W = Math.ceil(widths.reduce((a, b) => a + b, 0)) + pad * 2, H = S + pad * 2;
    cv.width = W; cv.height = H;
    cx.font = font; cx.fillStyle = cx.strokeStyle = "#fff"; cx.lineJoin = "round"; cx.lineWidth = S * 0.075;
    const base = pad + S * 0.86;
    let x = pad;
    [...text].forEach((c, i) => { cx.fillText(c, x, base); cx.strokeText(c, x, base); x += widths[i]; });
    const px = cx.getImageData(0, 0, W, H).data;
    const out = new Float64Array(W * H), inn = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) { const on = px[i * 4 + 3] > 127; out[i] = on ? 0 : 1e12; inn[i] = on ? 1e12 : 0; }
    edt(out, W, H); edt(inn, W, H);
    let sdf = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) sdf[i] = Math.sqrt(out[i]) - Math.sqrt(inn[i]);
    for (let pass = 0; pass < 3; pass++) {
      const s = sdf.slice();
      for (let y = 1; y < H - 1; y++) for (let X = 1; X < W - 1; X++) {
        const i = y * W + X;
        s[i] = (sdf[i] * 2 + sdf[i - 1] + sdf[i + 1] + sdf[i - W] + sdf[i + W]) / 6;
      }
      sdf = s;
    }
    if (word) gl.deleteTexture(word.t);
    const t = texture();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, W, H, 0, gl.RED, gl.FLOAT, sdf);
    const unit = size / S / stage.height;               // atlas px -> stage heights
    const ox = (box.left - stage.left) / stage.height - pad * unit;
    const oy = (box.top + box.height / 2 - stage.top) / stage.height - (base - S * 0.35) * unit;

    // drips hang from the undersides of the letters
    const floor = [];
    for (let X = pad; X < W - pad; X++) {
      let y = H - 1;
      while (y > 0 && sdf[y * W + X] > -5) y--;
      if (y > base - S * 0.2) floor.push([X, y]);
    }
    const drops = [], n = 11;
    for (let i = 0; i < n && floor.length; i++) {
      const [X, y] = floor[Math.floor(((i + 0.5 + Math.sin(i * 5.3) * 0.33) / n) * floor.length)];
      const r = 0.5 + 0.5 * Math.sin(i * 12.7);
      drops.push({ x: ox + X * unit, y: oy + y * unit, r: (3.4 + r * 4.6) * unit, len: S * unit * (0.05 + 0.26 * r * r), fast: 0.35 + 0.65 * Math.abs(Math.sin(i * 3.1)) });
    }
    word = { t, box: [ox, oy, W * unit, H * unit], unit, drops };
  };

  /* --------------------------------------------------------------- input */

  const pointer = { x: innerWidth * 0.6, y: innerHeight * 0.3, px: 0, py: 0, seen: false, last: -1e9, lit: 0 };
  let hue = 0;
  const sceneAt = (x, y) => scenes.find((s) => {
    const r = s.stage.getBoundingClientRect();
    return y >= r.top && y <= r.bottom && x >= r.left && x <= r.right;
  });
  const moveTo = (x, y) => {
    if (!pointer.seen || performance.now() - pointer.last > 400) { pointer.px = x; pointer.py = y; }
    pointer.x = x; pointer.y = y; pointer.seen = true; pointer.last = performance.now();
  };
  addEventListener("pointermove", (e) => e.pointerType !== "touch" && moveTo(e.clientX, e.clientY), { passive: true });
  addEventListener("touchmove", (e) => moveTo(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  addEventListener("click", (e) => {
    if (e.target.closest("a, button")) return;
    const s = sceneAt(e.clientX, e.clientY);
    if (!s || !s.wet || s.calm) return;
    const r = s.stage.getBoundingClientRect();
    s.blob = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, 0.045 + Math.random() * 0.03, hue++ % 5];
  });

  /* ----------------------------------------------------------- rendering */

  let quality = Math.min(devicePixelRatio || 1, 1.5);

  const upright = matchMedia("(orientation: portrait)");

  const measure = () => {
    for (const s of scenes) {
      // the whole picture, unpinned, with only its brushstrokes moving (see styles.css)
      s.calm = !!s.spec.calmOnPhones && upright.matches;
      const w = s.stage.clientWidth, h = s.stage.clientHeight;
      const W = Math.round(w * quality), H = Math.round(h * quality);
      if (s.canvas.width !== W || s.canvas.height !== H) { s.canvas.width = W; s.canvas.height = H; }
      if (!s.sim || Math.abs(s.w / s.h - w / h) > 0.01) { free(s.sim); s.sim = null; }
      s.w = w; s.h = h;
    }
    const W = Math.max(...scenes.map((s) => s.canvas.width)), H = Math.max(...scenes.map((s) => s.canvas.height));
    if (glCanvas.width !== W || glCanvas.height !== H) { glCanvas.width = W; glCanvas.height = H; }
  };

  const makeSim = (s) => {
    const a = s.w / s.h, n = 132;
    const vw = Math.round(a > 1 ? n * a : n), vh = Math.round(a > 1 ? n : n / a);
    s.sim = { vel: pair(vw, vh), prs: pair(vw, vh), div: target(vw, vh), map: pair(vw * 3, vh * 3) };
  };

  const simulate = (s, dt, time, scroll) => {
    const { vel, prs, div, map } = s.sim, a = s.w / s.h;
    const F = s.force || [0, 0, 0, 0, 0, 0, 0.05];
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    const common = () => { gl.uniform1f(U.asp, a); gl.uniform1f(U.dt, dt); gl.uniform2f(U.texel, 1 / vel.a.w, 1 / vel.a.h); };
    use(P.advect); common(); tex("vel", 0, vel.a.t);
    gl.uniform2f(U.a, F[0], F[1]); gl.uniform2f(U.b, F[2], F[3]); gl.uniform2f(U.force, F[4], F[5]);
    gl.uniform1f(U.radius, F[6]); gl.uniform1f(U.scroll, scroll); gl.uniform1f(U.time, time);
    blit(vel.b); vel.swap();
    use(P.diverge); common(); tex("vel", 0, vel.a.t); blit(div);
    use(P.pressure); common(); tex("div", 1, div.t);
    for (let i = 0; i < 14; i++) { tex("prs", 0, prs.a.t); blit(prs.b); prs.swap(); }
    use(P.project); common(); tex("prs", 0, prs.a.t); tex("vel", 1, vel.a.t); blit(vel.b); vel.swap();
    use(P.carry); common(); tex("vel", 0, vel.a.t); tex("map", 1, map.a.t);
    gl.uniform4f(U.blob, ...(s.blob ? s.blob.slice(0, 3) : [0, 0, 0]), 0);
    gl.uniform1f(U.hue, s.blob ? s.blob[3] : 0); gl.uniform1f(U.seed, (time * 7.7) % 50);
    blit(map.b); map.swap();
    s.force = null; s.blob = null;
  };

  const cropFor = (s, travel, held) => {
    if (s.calm) return [0, 0, 1, 1];
    const a = s.w / s.h, { ia } = s.art, tall = a < 1;
    if (tall && s.spec.fx === "lantern") {
      // tall screens: start on the galleries, then pull back until the whole head fits
      const t = ease(range(held, 0.3, 0.72)), mix = (p, q) => p + (q - p) * t;
      const sw = 0.46 * (0.88 / 0.46) ** t, sh = (sw * ia) / a;
      return [mix(0.6, 0.52) - sw / 2, mix(0.44, 0.5) - sh / 2, sw, sh];
    }
    const zoom = s.thousand || s.spec.fx === "endless" ? 1 : 1.03 + 0.05 * (1 - travel);
    const sw = (a > ia ? 1 : a / ia) / zoom, sh = (a > ia ? ia / a : 1) / zoom;
    const [p0, p1] = s.spec.pan;
    const fx = tall ? p0 + (p1 - p0) * ease(travel) : s.spec.focus[0], fy = s.spec.focus[1];
    return [fx * (1 - sw), fy * (1 - sh), sw, sh];
  };

  const render = (s, now, time, rect) => {
    const W = s.canvas.width, H = s.canvas.height, a = s.w / s.h, vh = innerHeight;
    const hostRect = s.host.getBoundingClientRect();
    const enter = clamp((vh - hostRect.top) / s.h);                              // rising into view
    const held = clamp(-(hostRect.top - (vh - s.h) / 2) / Math.max(1, hostRect.height - s.h)); // pinned
    const travel = s.hero ? held : clamp(enter * 0.4 + held * 0.6);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);

    const wet = s.wet && !s.calm;
    const reveal = s.hero || !wet ? 1 : clamp(enter * 0.55 + held * 1.1 - 0.15);
    const trick = { endless: 0, lantern: 1, strings: 2 }[s.spec.fx];
    const living = !s.thousand || held > 0.74;
    const crop = cropFor(s, travel, held);
    if (trick !== undefined) {
      // the staircase needs its whole picture, not just the part on screen
      const [bw, bh] = trick === 0 ? [s.art.img.naturalWidth, s.art.img.naturalHeight] : [W, H];
      if (!s.buf || s.buf.w !== bw || s.buf.h !== bh) {
        if (s.buf) { gl.deleteTexture(s.buf.t); gl.deleteFramebuffer(s.buf.f); }
        s.buf = picture(bw, bh);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.buf.f);
      gl.viewport(0, 0, bw, bh);
    }
    const whole = trick === 0;
    if (living) {
      use(P.paint);
      tex("art", 0, s.art.t); tex("flow", 1, s.art.flow); tex("map", 2, wet ? s.sim.map.a.t : dry.t);
      const hasWord = s.hero && word && s.skin;
      tex("word", 3, hasWord ? word.t : s.art.t); tex("skin", 4, hasWord ? s.skin.t : s.art.t);
      gl.uniform4f(U.crop, ...(whole ? [0, 0, 1, 1] : crop));
      gl.uniform2f(U.px, whole ? 1 / s.buf.w : 1 / W, whole ? 1 / s.buf.h : 1 / H);
      gl.uniform2f(U.light, (pointer.x - rect.left) / rect.width, (pointer.y - rect.top) / rect.height);
      gl.uniform1f(U.asp, whole ? s.art.ia : a); gl.uniform1f(U.time, time); gl.uniform1f(U.amp, s.spec.amp); gl.uniform1f(U.speed, s.spec.speed);
      gl.uniform1f(U.lit, trick === undefined ? pointer.lit : 0); gl.uniform1i(U.kind, s.spec.kind);
      gl.uniform1f(U.edge, s.hero ? 0.9 : wet ? 0 : 2);
      gl.uniform1f(U.drip, 0.9);
      gl.uniform1f(U.sweep, wet && !s.hero ? reveal : -1);
      gl.uniform1i(U.drips, hasWord ? word.drops.length : 0);
      if (hasWord) {
        const birth = 1 - (1 - clamp((now - s.born) / 1700)) ** 3;
        const age = clamp((now - s.born - 700) / 9000);
        const d = new Float32Array(48);
        word.drops.forEach((q, i) => d.set([q.x, q.y, q.r, Math.min(q.len * (0.15 + 0.85 * (1 - (1 - age) ** 2)) + held ** 1.35 * 0.85 * q.fast, 0.8 + 0.16 * q.fast - q.y)], i * 4));
        gl.uniform4fv(U.drop, d); gl.uniform4f(U.wordBox, ...word.box); gl.uniform1f(U.wordUnit, word.unit);
        gl.uniform1f(U.melt, held); gl.uniform1f(U.birth, birth);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    if (trick !== undefined) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      use(P.trick);
      tex("src", 0, s.buf.t);
      gl.generateMipmap(gl.TEXTURE_2D);
      tex("art", 1, s.art.t);
      gl.uniform1i(U.trick, trick); gl.uniform1i(U.count, s.count || 48); gl.uniform1fv(U.pluck, s.pluck);
      gl.uniform1f(U.asp, a); gl.uniform1f(U.ia, s.art.ia); gl.uniform1f(U.time, time);
      gl.uniform1f(U.held, held); gl.uniform1f(U.enter, enter);
      gl.uniform1f(U.lod, Math.log2((crop[3] * s.buf.h) / H));
      gl.uniform4f(U.crop, ...crop); gl.uniform2f(U.px, 1 / W, 1 / H);
      gl.uniform2f(U.light, ...(s.lamp || [0.5, 0.4]));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    if (s.thousand && held < 0.86 && atlas) {
      const grid = a > 1 ? [40, 25] : [25, 40];
      const id = a > 1 ? 12 * 40 + 20 : 20 * 25 + 12;
      use(P.tile);
      tex("atlas", 0, atlas); tex("art", 1, s.art.t);
      gl.uniform1f(U.asp, a); gl.uniform2f(U.grid, ...grid); gl.uniform1i(U.chosen, id);
      gl.uniform1f(U.gather, range(enter * 0.55 + held * 2.2, 0.12, 1));
      gl.uniform1f(U.let_go, range(held, 0.3, 0.66)); gl.uniform1f(U.keep, range(held, 0.5, 0.74));
      gl.uniform1f(U.ia, s.art.ia); gl.uniform2f(U.focus, ...s.spec.focus);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(U.one, 0); gl.uniform1f(U.fade, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1000);
      gl.uniform1i(U.one, 1); gl.uniform1f(U.fade, 1 - range(held, 0.76, 0.86));
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
    }

    s.cx.clearRect(0, 0, W, H);
    s.cx.drawImage(glCanvas, 0, glCanvas.height - H, W, H, 0, 0, W, H);
    s.stage.style.setProperty("--shown", s.thousand ? range(held, 0.78, 0.9) : range(reveal, 0.85, 1));
    if (s.hero) s.stage.style.setProperty("--gone", range(held, 0.05, 0.4));
  };

  /* -------------------------------------------- headings arrive melted */

  const NS = "http://www.w3.org/2000/svg";
  const defs = document.createElementNS(NS, "svg");
  defs.setAttribute("width", "0"); defs.setAttribute("height", "0");
  defs.setAttribute("aria-hidden", "true"); defs.style.position = "absolute";
  document.body.append(defs);
  const melts = [...document.querySelectorAll(".manifesto h2, .refrain, .pour")].map((el, i) => {
    const f = document.createElementNS(NS, "filter");
    f.id = `melt-${i}`;
    for (const [k, v] of Object.entries({ x: "-5%", y: "-60%", width: "110%", height: "260%", "color-interpolation-filters": "sRGB" })) f.setAttribute(k, v);
    // vertical streaks only: red is pinned to neutral so nothing slides sideways
    f.innerHTML = `<feTurbulence type="fractalNoise" baseFrequency="0.035 0.0015" numOctaves="2" seed="${i * 7 + 2}"/>
      <feColorMatrix values="0 0 0 0 .5  0 1.7 0 0 -.62  0 0 0 0 0  0 0 0 0 1" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" xChannelSelector="R" yChannelSelector="G" scale="0"/>`;
    defs.append(f);
    return { el, disp: f.querySelector("feDisplacementMap"), id: f.id, was: -1 };
  });
  const meltHeadings = () => {
    const vh = innerHeight;
    for (const m of melts) {
      const r = m.el.getBoundingClientRect();
      if (r.top > vh * 1.3 || (r.bottom < 0 && m.was === 1)) continue;
      const t = range(vh * 1.02 - r.top, 0, vh * 0.42);
      if (Math.abs(t - m.was) < 0.002) continue;
      m.was = t;
      m.disp.setAttribute("scale", ((1 - t) ** 1.8 * 420).toFixed(1));
      m.el.style.filter = t >= 1 ? "" : `url(#${m.id})`;
      m.el.style.opacity = clamp(t * 4);
    }
  };

  /* ------------------------------------------- lantern and string input */

  const play = (s, r, dt, time, idle) => {
    const inside = !idle && pointer.y >= r.top && pointer.y <= r.bottom;
    const x = (pointer.x - r.left) / r.width, y = (pointer.y - r.top) / r.height;
    if (s.spec.fx === "lantern") {
      const goal = inside ? [x, y] : [0.5 + 0.3 * Math.sin(time * 0.5), 0.45 + 0.2 * Math.sin(time * 0.83 + 1)];
      s.lamp = s.lamp || goal;
      s.lamp = s.lamp.map((v, i) => v + (goal[i] - v) * Math.min(1, dt * 7));
    }
    if (s.spec.fx === "strings") {
      const n = (s.count = s.w > s.h ? 48 : 22);
      const decay = Math.exp(-dt * 1.5);
      for (let i = 0; i < n; i++) s.pluck[i] *= decay;
      const hit = (i, v) => { if (i >= 0 && i < n) s.pluck[i] = Math.max(s.pluck[i], v); };
      if (inside) {
        const from = ((pointer.px - r.left) / r.width) * n, to = x * n;
        const force = clamp(Math.abs(to - from) * 0.5 + 0.25, 0, 1);
        for (let e = Math.ceil(Math.min(from, to) - 0.5); e < Math.max(from, to) - 0.5; e++) hit(e, force);
      } else {
        // the orchestra keeps playing: a soft run up and down the strings
        s.beat = (s.beat || 0) + dt * n * 0.28;
        const at = Math.floor(s.beat) % (2 * n);
        hit(at < n ? at : 2 * n - 1 - at, 0.32);
      }
    }
  };

  /* ---------------------------------------------------------------- loop */

  let last = 0, lastY = scrollY, push = 0, slow = 0, frames = 0, lost = false;
  const frame = (now) => {
    if (lost) return;
    requestAnimationFrame(frame);
    const gapMs = now - last;
    const dt = Math.min(gapMs / 1000, 0.033) || 0.016;
    last = now;
    const time = (now / 1000) % 3600;

    // drop resolution, never frames
    if (gapMs < 200 && ++frames > 40) {
      slow = slow * 0.95 + gapMs * 0.05;
      if (slow > 25 && quality > 0.6) { quality = Math.max(0.6, quality * 0.8); slow = 16; frames = 0; measure(); }
    }

    const dy = scrollY - lastY; lastY = scrollY;
    push = push * 0.8 + clamp(-dy / innerHeight, -0.12, 0.12) * 0.12;

    const idle = now - pointer.last > 3500;
    pointer.lit += ((idle && !pointer.seen ? 0.7 : 1) - pointer.lit) * 0.05;

    for (const s of scenes) {
      const r = s.stage.getBoundingClientRect();
      if (!s.art || r.bottom < 0 || r.top > innerHeight || !s.h) continue;
      if (s.wet && !s.calm && !s.sim) makeSim(s);
      if (!s.born) { s.born = now; s.host.classList.add("live-paint"); }

      if (!s.wet || s.calm) {
        play(s, r, dt, time, idle);
        render(s, now, time, r);
        continue;
      }
      if (idle) {
        // nobody is touching it, so an invisible brush wanders through
        const at = (t) => [0.5 + 0.36 * Math.sin(t * 0.61 + 1), 0.45 + 0.3 * Math.sin(t * 0.93)];
        const p = at(time), q = at(time - dt), k = (s.hero ? 0.05 : 0.022) * Math.min(1, s.w / s.h);
        s.force = [q[0], q[1], p[0], p[1], ((p[0] - q[0]) / dt) * (s.w / s.h) * k, ((p[1] - q[1]) / dt) * k, 0.08];
        if (s.hero && !pointer.seen) { pointer.x = r.left + p[0] * r.width; pointer.y = r.top + p[1] * r.height; }
      } else if (pointer.y >= r.top && pointer.y <= r.bottom) {
        const x = (pointer.x - r.left) / r.width, y = (pointer.y - r.top) / r.height;
        const X = (pointer.px - r.left) / r.width, Y = (pointer.py - r.top) / r.height;
        const lim = (v) => clamp(v, -2.2, 2.2);
        s.force = [X, Y, x, y, lim(((x - X) * (s.w / s.h)) / dt) * 0.34, lim((y - Y) / dt) * 0.34, 0.055];
      }
      simulate(s, dt, time, Math.abs(push) > 1e-4 ? push : 0);
      render(s, now, time, r);
    }
    pointer.px = pointer.x; pointer.py = pointer.y;
    meltHeadings();
  };

  glCanvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; bail(); });

  const start = async () => {
    measure();
    const hero = scenes.find((s) => s.hero);
    if (hero) {
      const [art, skin] = await Promise.all([
        load(hero.name), load("last-sky"),
        Promise.race([document.fonts.load('900 100px "Fraunces"', "SLOP"), new Promise((r) => setTimeout(r, 2500))]).catch(() => {}),
      ]);
      hero.art = art; hero.skin = skin;
      makeWord(hero);
    }
    requestAnimationFrame(frame);
    await Promise.all(scenes.filter((s) => !s.hero).map(async (s) => { s.art = await load(s.name); }));
    await buildAtlas();
  };

  let timer;
  addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { measure(); const h = scenes.find((s) => s.hero); if (h && h.art) makeWord(h); }, 120);
  });

  start().catch((error) => { console.error("paint:", error); lost = true; bail(); });
})();
