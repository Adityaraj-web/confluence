// The reference's fragment shader, byte for byte. A change needs Adityaraj's word (the test compares them).
export const WATER_FRAG = `precision highp float;
uniform vec2 uRes;      /* canvas size, css px */
uniform float uDpr, uTop, uTime, uShare, uY0, uSea; /* uTop: document y of the canvas top; uSea: document y where the river ends */
uniform vec3 uP[16];    /* river control points: document y, centre x, half width */
uniform int uN;
uniform vec4 uTrib;     /* maker reach, pool reach, maker power, tributary height */
uniform vec3 uPtr;      /* pointer x, document y, strength */
uniform vec3 uIsle;     /* the island in the scene: start y, end y, half gap */
uniform vec3 uCalm[2];  /* still water under the two labels: x, document y, radius */
const vec3 JADE_D=vec3(.024,.235,.220), JADE=vec3(.043,.392,.357), JADE_L=vec3(.196,.655,.580);
const vec3 SILT_D=vec3(.510,.333,.165), SILT=vec3(.757,.557,.325), SILT_L=vec3(.925,.796,.596);
const vec3 MIX_D=vec3(.094,.267,.224), MIX=vec3(.176,.392,.322), MIX_L=vec3(.420,.604,.502);
const vec3 LAND=vec3(.914,.941,.925), BED=vec3(.851,.855,.780), INK=vec3(.043,.169,.173), FOAM=vec3(.973,.965,.918);
float h21(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
const mat2 ROT=mat2(.8,.6,-.6,.8);
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=ROT*p*2.03+7.1;a*=.5;}return s;}
vec3 path(float y){vec3 r=vec3(uP[0].y,uP[0].z,0.);
  for(int i=0;i<15;i++){if(i>=uN-1)break;vec3 a=uP[i],b=uP[i+1];
    if(y>=a.x){float t=clamp((y-a.x)/(b.x-a.x),0.,1.),s=t*t*(3.-2.*t);
      r=vec3(mix(a.y,b.y,s),mix(a.z,b.z,s),(b.y-a.y)*6.*t*(1.-t)/(b.x-a.x));}}
  return r;}
void main(){
  vec2 P=vec2(gl_FragCoord.x/uDpr, uRes.y-gl_FragCoord.y/uDpr+uTop);
  float d=P.y-uY0, hw, dist, across, maker=0., seam=0., g=0., quiet=0., inner=0., dry=1e4; vec3 c=path(max(P.y,uY0)); hw=c.y;
  float us=2.*uShare-1., calm=0.;
  for(int i=0;i<2;i++){vec2 k=(P-uCalm[i].xy)/max(uCalm[i].z,1.);calm=max(calm,exp(-dot(k,k)*1.4));}
  vec2 e=P-uPtr.xy; float er=exp(-dot(e,e)/7000.)*uPtr.z, ca=cos(er*2.6), sa=sin(er*2.6);
  vec2 W=uPtr.xy+mat2(ca,-sa,sa,ca)*e; vec2 flow;
  if(d<0.){
    float t=-d/uTrib.w, jc=c.x+hw*(uShare-1.), sc=c.x+hw*uShare;
    float jx=jc-uTrib.x*pow(t,uTrib.z), js=uTrib.x*uTrib.z*pow(max(t,1e-4),uTrib.z-1.)/uTrib.w;
    float sx=sc+uTrib.y*pow(t,1.9), ss=uTrib.y*1.9*pow(max(t,1e-4),.9)/uTrib.w;
    float jq=sqrt(1.+js*js), sq=sqrt(1.+ss*ss);
    float jd=abs(P.x-jx)/jq-hw*uShare, sd=abs(P.x-sx)/sq-hw*(1.-uShare);
    if(uShare<.004){jd=1e4;} if(uShare>.996){sd=1e4;}
    dry=min(abs(P.x-jx-hw*.45)/jq-hw*.40+smoothstep(0.,.10,uShare)*400., abs(P.x-sx+hw*.45)/sq-hw*.40+smoothstep(0.,.10,1.-uShare)*400.);
    maker=jd<sd?1.:0.; dist=min(jd,sd);
    across=maker>.5?(W.x-jx)/jq+hw*(uShare-1.):(W.x-sx)/sq+hw*uShare;
    inner=(maker>.5?step(jx,P.x):step(P.x,sx))*(1.-smoothstep(0.,120.,-d));
    flow=vec2(across,W.y-uTime*30.);
  } else {
    /* slope-corrected distance: cheap, and it never jumps between two bends */
    float q=sqrt(1.+c.z*c.z); dist=abs(P.x-c.x)/q-hw; across=(W.x-c.x)/q;
    float open=smoothstep(uIsle.x,uIsle.x+260.,P.y)*(1.-smoothstep(uIsle.y-260.,uIsle.y,P.y)), gp=uIsle.z*open, mid=us*hw;
    quiet=smoothstep(uIsle.x-320.,uIsle.x,P.y)*(1.-smoothstep(uIsle.y,uIsle.y+320.,P.y));
    float wob=quiet>0.?quiet*((fbm(vec2(3.7,P.y*.021))-.5)*34.+(vn(vec2(9.1,P.y*.11))-.5)*5.):0.;
    if(gp>0.){float a=(P.x-c.x)/q; dist=max(abs(a)-hw-gp, gp-abs(a-mid+wob)-(1.-smoothstep(0.,16.,gp))*60.); across+=a+wob<mid?gp:-gp;}
    g=smoothstep(0.,1000.,d); vec2 s=vec2(across-us*hw,W.y-uTime*30.); float x0=s.x;
    float amp=smoothstep(0.,60.,d)*mix(5.,min(hw,150.)*.74,g)*(1.-quiet);
    for(int i=1;i<6;i++){float f=float(i),w=.0125*f*(1.-.30*g);
      s.x+=amp*.50/f*sin(s.y*w+uTime*.11*f+f*1.9); s.y+=amp*.78/f*cos(s.x*w*1.4+f*4.1);}
    s.x+=(fbm(s*.021)-.5)*amp;
    seam=s.x+wob; maker=uShare<.004?0.:uShare>.996?1.:1.-smoothstep(-1.2,1.2,seam);
    if(gp>.5){float k=(P.x-c.x)/q+wob<mid?-1.:1.; seam=k*60.; maker=k<0.&&uShare>.004?1.:0.;}
    flow=vec2(across+(s.x-x0)*.55,W.y-uTime*30.+(s.y-W.y+uTime*30.)*.35);
  }
  float bank=(fbm(P*.0105)-.5)*30.*(1.-inner)+(fbm(P*.055)-.5)*6.; dist+=bank;
  vec3 land=LAND; float el=max(dist,0.);
  if(dist>-2.){
    float con=el/(17.+el*.05), lw=fwidth(con), ln=abs(fract(con)-.5);
    land=mix(LAND,INK,(1.-smoothstep(0.,1.25*lw,.5-ln))*.21*exp(-el/165.));
    land=mix(land,BED,smoothstep(13.,3.,dist)*.95);
    float hatch=smoothstep(.62,.9,sin((P.x+P.y)*.62)); land=mix(land,mix(BED,SILT_D,.16+.20*hatch),smoothstep(1.,-1.,dry+bank)*.9);
  }
  vec3 col=land;
  if(dist<2.){
    float shoal=smoothstep(-30.,0.,dist)*(1.-inner);
    float a=fbm(vec2(flow.x*.021,flow.y*.0062)), b=fbm(ROT*vec2(flow.x*.070+a*2.4,flow.y*.015+a*3.2)), k=fbm(ROT*vec2(flow.x*.19+b*4.,flow.y*.024+b));
    float m1=max(smoothstep(.20,.62,a),calm*.95), m2=smoothstep(.48,.80,b)*.60+shoal*.30, m3=smoothstep(.60,.78,k)*.16;
    vec3 jade=mix(mix(JADE_D,JADE,m1),JADE_L,m2)+m3, silt=mix(mix(SILT_D,SILT,m1),SILT_L,m2)+m3;
    col=mix(silt,jade,maker);
    if(d>=0.){
      float mx=smoothstep(uSea-uY0-1100.,uSea-uY0-100.,d); col=mix(col,mix(mix(MIX_D,MIX,m1),MIX_L,m2*.8)+m3*.6,mx);
      float wisp=exp(-abs(seam)/mix(2.5,7.,g))*smoothstep(.40,.74,vn(vec2(P.y*.045-uTime*.8,seam*.12)));
      if(uShare>.004&&uShare<.996) col=mix(col,FOAM,wisp*.82*(1.-mx)*smoothstep(0.,170.,d)*(1.-smoothstep(0.,.85,quiet)));
    }
    col=mix(land,col,smoothstep(.9,-.9,dist));
  }
  gl_FragColor=vec4(col,1.);
}
`
