import type { VisualStyleId } from '../types/story';

export const HERO_BACKDROP_URL =
  '/src/assets/images/hero_cinema_backdrop_1796622739773.jpg';

export interface StylePreset {
  id: VisualStyleId;
  name: string;
  shortTag: string;
  description: string;
  imageUrl: string;
  fallbackGradient: string;
}

export const VISUAL_STYLES: StylePreset[] = [
  {
    id: 'documental-cinematografico',
    name: 'Documental Cinematográfico',
    shortTag: 'Fotografía 35 mm · Lente anamórfico',
    description:
      'Tomas realistas de documental de alto presupuesto, luz natural dramática y grano fílmico.',
    imageUrl: '/src/assets/images/style_realista_cine_1796622742542.jpg',
    fallbackGradient: 'from-slate-900 via-zinc-900 to-black',
  },
  {
    id: 'ilustracion-realista',
    name: 'Ilustración Realista',
    shortTag: 'Arte conceptual · Detalle editorial',
    description:
      'Ilustraciones minuciosas de nivel museo con proporciones realistas e iluminación envolvente.',
    imageUrl: '/src/assets/images/hero_cinema_backdrop_1796622739773.jpg',
    fallbackGradient: 'from-indigo-950 via-slate-900 to-zinc-950',
  },
  {
    id: 'comic-novela-grafica',
    name: 'Cómic Novela Gráfica',
    shortTag: 'Tinta expresiva · Contraste noir',
    description:
      'Sombras marcadas en tinta negra, pinceladas angulares y atmósfera de novela gráfica.',
    imageUrl: '/src/assets/images/style_comic_oscuro_1796622744344.jpg',
    fallbackGradient: 'from-rose-950 via-zinc-950 to-black',
  },
  {
    id: 'pintura-digital',
    name: 'Pintura Digital',
    shortTag: 'Matte painting · Luz volumétrica',
    description:
      'Pinceladas pictóricas, cielos majestuosos y gran profundidad atmosférica en cada plano.',
    imageUrl: '/src/assets/images/style_anime_moderno_1796622741845.jpg',
    fallbackGradient: 'from-amber-950 via-slate-900 to-zinc-950',
  },
];

export interface SampleScript {
  id: string;
  title: string;
  category: string;
  estimatedLabel: string;
  styleId: VisualStyleId;
  script: string;
}

export const SAMPLE_SCRIPTS: SampleScript[] = [
  {
    id: 'biblioteca-alejandria',
    title: 'Los secretos de la Biblioteca de Alejandría',
    category: 'Historia · Documental',
    estimatedLabel: '~56 s · 4 escenas',
    styleId: 'documental-cinematografico',
    script: `00:00 - 00:14
(Visual: Plano aéreo majestuoso del antiguo puerto de Alejandría al atardecer con su gran faro encendido y barcos de madera llegando a la costa)
Narrador: Hace más de dos mil años, a orillas del Mediterráneo, se levantó el proyecto intelectual más ambicioso de la antigüedad: reunir todo el conocimiento humano bajo un mismo techo.

00:14 - 00:28
(Visual: Interior monumental de una biblioteca clásica de piedra con miles de pergaminos ordenados, columnas altas y rayos de luz dorada entrando por los ventanales)
Narrador: La Gran Biblioteca de Alejandría no era solo un archivo de papiros. Era un centro de investigación donde astrónomos, matemáticos y poetas debatían cómo funcionaba el universo.

00:28 - 00:42
(Visual: Primer plano de un sabio anciano midiendo sombras sobre un mapa antiguo de papiro con un compás de bronce bajo la luz cálida de una lámpara de aceite)
Narrador: Allí mismo, Eratóstenes calculó la circunferencia de la Tierra usando apenas dos sombras y geometría simple, logrando una precisión que todavía asombra a los científicos modernos.

00:42 - 00:56
(Visual: Estanterías antiguas envueltas en una neblina suave y polvo iluminado por el último rayo de sol, transmitiendo nostalgia y misterio histórico)
Narrador: Con el paso de los siglos, sus salas fueron desapareciendo en silencio. Sin embargo, el ideal que nació en Alejandría nunca murió: compartir el saber para iluminar el futuro.`,
  },
  {
    id: 'abismo-oceanico',
    title: 'Vida a cuatro mil metros bajo el mar',
    category: 'Ciencia · Naturaleza',
    estimatedLabel: '~54 s · 4 escenas',
    styleId: 'ilustracion-realista',
    script: `00:00 - 00:14
(Visual: Sumergible de exploración iluminando con potentes focos una enorme pared de roca basáltica en las profundidades azules del océano)
Narrador: Conocemos con mayor detalle la superficie de Marte que el suelo de nuestros propios océanos. A cuatro mil metros de profundidad, la luz del sol desaparece por completo.

00:14 - 00:27
(Visual: Medusas y peces abisales bioluminiscentes brillando con suaves destellos azules y turquesa en la inmensa oscuridad submarina)
Narrador: Sin embargo, este territorio silencioso está lleno de vida. Cientos de especies fabrican su propia luz fría para orientarse, comunicarse y sobrevivir bajo una presión colosal.

00:27 - 00:41
(Visual: Chimeneas hidrotermales en el fondo marino liberando columnas de minerales cálidos iluminadas por reflectores científicos)
Narrador: Junto a las fuentes hidrotermales brota agua rica en minerales que sostiene ecosistemas enteros, demostrando que la vida puede prosperar incluso sin energía solar.

00:41 - 00:54
(Visual: El sumergible ascendiendo lentamente hacia suaves rayos de luz solar que atraviesan la superficie turquesa del mar)
Narrador: Cada nueva expedición confirma la misma certeza: debajo de las olas aún duerme la última gran frontera inexplorada de la Tierra.`,
  },
  {
    id: 'enigma-relojero',
    title: 'El caso del reloj detenido',
    category: 'Misterio · Crónica noir',
    estimatedLabel: '~52 s · 4 escenas',
    styleId: 'comic-novela-grafica',
    script: `00:00 - 00:13
(Visual: Callejón europeo empedrado bajo la lluvia nocturna, un farol cálido reflejado en los charcos y una gran torre de reloj al fondo entre la niebla)
Narrador: En el invierno de 1924, todos los relojes públicos de la ciudad se detuvieron exactamente al mismo tiempo: las once y cincuenta y nueve de la noche.

00:13 - 00:26
(Visual: Investigador con abrigo largo y sombrero observando un antiguo reloj de bolsillo de latón junto a una ventana empañada por la lluvia)
Narrador: Los periódicos culparon al frío extremo, pero los ingenieros municipales sabían que cada torre funcionaba con un mecanismo completamente independiente.

00:26 - 00:39
(Visual: Taller silencioso de relojería con cientos de engranajes dorados sobre una mesa de madera y una carta sellada con lacre rojo)
Narrador: En el taller del maestro relojero nadie encontró desorden. Solo había un plano doblado y una nota breve: el tiempo no se rompe, simplemente espera.

00:39 - 00:52
(Visual: Silueta del investigador mirando hacia la esfera iluminada de la torre principal mientras la niebla envuelve los tejados)
Narrador: Un siglo después, los archivos siguen abiertos y las manecillas originales se conservan detenidas en el museo central, recordando aquella noche imposible.`,
  },
  {
    id: 'ciudades-perdidas',
    title: 'La ciudad oculta entre las nubes',
    category: 'Arqueología · Viajes',
    estimatedLabel: '~56 s · 4 escenas',
    styleId: 'pintura-digital',
    script: `00:00 - 00:14
(Visual: Ruinas de piedra antiguas en la cima de una montaña cubierta de selva verde y nubes doradas al amanecer)
Narrador: Durante siglos, los viajeros escucharon leyendas sobre una ciudadela de piedra construida tan alto que parecía flotar por encima de las tormentas.

00:14 - 00:28
(Visual: Sendero estrecho de escalones de granito tallados en la ladera de la montaña rodeado de helechos húmedos y neblina luminosa)
Narrador: Sus arquitectos no contaban con maquinaria moderna ni ruedas, pero lograron encajar bloques gigantescos con tal exactitud que ni siquiera una hoja cabe entre ellos.

00:28 - 00:42
(Visual: Terrazas agrícolas escalonadas brillando bajo el sol de la mañana con canales de agua cristalina corriendo por la piedra)
Narrador: Más que una fortaleza, el lugar funcionaba como un observatorio astronómico y un santuario agrícola diseñado en perfecta armonía con la montaña.

00:42 - 00:56
(Visual: Panorámica amplia de toda la cordillera bañada en luz ámbar mientras las nubes se abren lentamente sobre las ruinas)
Narrador: Hoy sus muros siguen en pie frente al viento y la lluvia, recordándonos hasta dónde puede llegar el ingenio humano cuando observa la naturaleza.`,
  },
];

export function getStylePreset(id: VisualStyleId): StylePreset {
  return VISUAL_STYLES.find((s) => s.id === id) ?? VISUAL_STYLES[0];
}
