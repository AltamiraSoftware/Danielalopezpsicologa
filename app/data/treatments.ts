export type Treatment = {
  slug: string
  path: string
  navLabel: string
  cardTitle: string
  cardDescription: string
  metaTitle: string
  metaDescription: string
  heroTitle: string
  heroSubtitle: string
  heroBadges: string[]
  introTitle: string
  introBody: string
  introPoints: string[]
  symptoms: string[]
  approach: Array<{
    title: string
    description: string
  }>
  modality: {
    presencial: string
    online: string
  }
  professionalBlurb: string
  professionalHighlights: string[]
  faqs: Array<{
    question: string
    answer: string
  }>
  relatedTreatments: Array<{
    label: string
    href: string
  }>
  serviceType: string[]
}

const commonFaqs = [
  {
    question: "¿Puedo empezar aunque no tenga claro lo que me pasa?",
    answer:
      "Sí. La primera sesión también sirve para ordenar el motivo de consulta, resolver dudas y valorar si este espacio puede ayudarte.",
  },
  {
    question: "¿Las sesiones pueden ser online?",
    answer:
      "Sí. Podemos valorar si la videollamada encaja con tu situación. También atiendo en mi consulta de Chamartín.",
  },
  {
    question: "¿Cómo puedo pedir una primera sesión?",
    answer:
      "Puedes escribir por WhatsApp o dejar tus datos en el formulario. Te responderé el mismo día para revisar la disponibilidad.",
  },
]

export const treatments: Treatment[] = [
  {
    slug: "terapia-infanto-juvenil",
    path: "/tratamientos/terapia-infanto-juvenil",
    navLabel: "Terapia infanto-juvenil",
    cardTitle: "Psicología infantil y para adolescentes",
    cardDescription:
      "Atención psicológica para niños, adolescentes y familias cuando aparecen cambios emocionales o de conducta.",
    metaTitle: "Psicóloga infantil y de adolescentes en Chamartín, Madrid",
    metaDescription: "Psicología infantil y para adolescentes en Chamartín, Madrid. Consulta con Daniela López sobre la primera visita, la participación familiar y la modalidad online.",
    heroTitle: "Psicóloga infantil y de adolescentes en Chamartín, Madrid",
    heroSubtitle: "¿Has notado cambios en casa o en el colegio? Puedes hablar conmigo como madre, padre o tutor para decidir juntos cómo plantear la primera consulta.",
    heroBadges: ["Niños y adolescentes", "Orientación familiar", "Chamartín"],
    introTitle: "Psicología infantil en Madrid",
    introBody:
      "A veces niños y adolescentes expresan su malestar a través de cambios de conducta, dificultades emocionales o problemas para gestionar lo que sienten. El proceso también puede incluir orientación a madres, padres o cuidadores.",
    introPoints: [
      "Notas cambios emocionales o de comportamiento que te preocupan.",
      "Existen dificultades en casa, en el colegio o en sus relaciones.",
      "Como familia, necesitáis orientación para acompañarle mejor.",
    ],
    symptoms: [
      "Irritabilidad, tristeza o desregulación emocional frecuente.",
      "Problemas de conducta o conflictos en casa.",
      "Dificultades escolares o sociales.",
      "Ansiedad, miedos o bloqueos en determinadas situaciones.",
      "Cambios de sueño, apetito o motivación.",
      "Necesidad de pautas y orientación familiar.",
    ],
    approach: [
      {
        title: "Cómo es la primera consulta",
        description:
          "Una madre, un padre o un tutor inicia el contacto. Acordamos quién acudirá y cómo explicar la visita según la edad.",
      },
      {
        title: "Terapia para adolescentes",
        description:
          "Damos espacio a su propia versión de lo que ocurre. Hablamos de la confidencialidad, sus límites y qué información se compartirá con la familia.",
      },
      {
        title: "Orientación a padres y familias",
        description:
          "Podemos revisar situaciones concretas, como la despedida antes del colegio o las discusiones al volver a casa, y pensar juntos cómo afrontarlas.",
      },
    ],
    modality: {
      presencial:
        "Sesiones presenciales en Chamartín para trabajo terapéutico con niños, adolescentes y orientación familiar.",
      online:
        "La modalidad online puede valorarse según edad, motivo de consulta y situación concreta.",
    },
    professionalBlurb:
      "Mi formación en psicología infantojuvenil y mi experiencia en intervención en crisis en la Fundación ANAR forman parte de mi trayectoria con niños y adolescentes.",
    professionalHighlights: [
      "La mirada clínica tiene en cuenta tanto al menor como a su contexto relacional y familiar.",
      "La orientación a madres, padres o cuidadores puede formar parte del proceso cuando ayuda a sostener cambios.",
    ],
    faqs: [
      {
        question: "¿Quién viene a la primera consulta?",
        answer: "Antes de fijar la cita, hablamos con el adulto responsable para acordar quién asistirá y cómo explicarle el encuentro al niño o adolescente. También aclaramos el precio según el tipo de sesión.",
      },
      {
        question: "¿La intervención incluye a la familia?",
        answer:
          "Sí, cuando es necesario. En muchos casos se combinan sesiones con el menor y espacios de orientación familiar.",
      },
      {
        question: "¿La terapia online sirve en adolescentes?",
        answer:
          "Depende del caso. Puede ser útil en algunas situaciones, pero se valora según edad, motivo de consulta y disponibilidad de un espacio privado.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Ansiedad", href: "/tratamientos/ansiedad" },
      { label: "Autoestima", href: "/tratamientos/autoestima" },
      { label: "Duelo", href: "/tratamientos/duelo" },
    ],
    serviceType: ["Psicología infantil", "Terapia adolescentes", "Orientación familiar"],
  },
  {
    slug: "ansiedad",
    path: "/tratamientos/ansiedad",
    navLabel: "Ansiedad",
    cardTitle: "Ansiedad y regulación emocional",
    cardDescription:
      "Para preocupación constante, mente acelerada, bloqueo, ataques de ansiedad o dificultad para descansar.",
    metaTitle: "Psicóloga para la ansiedad en Madrid | Daniela López",
    metaDescription: "Terapia para la ansiedad en Chamartín, Madrid, y online. Conoce cómo es la primera sesión con Daniela López y consulta horarios y tarifas.",
    heroTitle: "Terapia para la ansiedad en Chamartín, Madrid",
    heroSubtitle: "Cuando la preocupación se alarga hasta la noche o empiezas a evitar planes, podemos explorar juntos qué ocurre y qué te gustaría volver a hacer.",
    heroBadges: ["Presencial en Chamartín", "Terapia online", "Adultos y adolescentes"],
    introTitle: "Cuándo pedir ayuda psicológica por ansiedad",
    introBody:
      "La ansiedad puede aparecer como preocupación constante, anticipación, síntomas físicos, bloqueo mental o sensación de no poder desconectar. En terapia revisamos qué está ocurriendo, qué lo mantiene y qué pasos pueden ayudarte a recuperar seguridad y margen.",
    introPoints: [
      "Sientes preocupación constante, anticipación excesiva o te cuesta desconectar incluso cuando no hay un motivo claro.",
      "Notas ataques de ansiedad, bloqueo, irritabilidad, insomnio o síntomas físicos que te preocupan.",
      "La ansiedad está afectando al descanso, al trabajo, a tus relaciones o a tu capacidad para sostener el día a día.",
    ],
    symptoms: [
      "Preocupación constante o sensación de alerta.",
      "Nudo en el pecho, palpitaciones o tensión corporal.",
      "Ataques de ansiedad o miedo a perder el control.",
      "Insomnio o mente acelerada al final del día.",
      "Bloqueo mental, saturación o irritabilidad.",
      "Evitación de situaciones, conversaciones o decisiones.",
    ],
    approach: [
      {
        title: "Comprender qué activa la ansiedad",
        description:
          "En la primera sesión valoramos cuándo empezó la preocupación, qué suele ocurrir antes y cómo afecta a tu descanso, al trabajo o a tus relaciones.",
      },
      {
        title: "Trabajar regulación emocional",
        description:
          "Elegimos una situación concreta que quieras afrontar y exploramos qué puedes hacer cuando empiezas a sentirte en alerta.",
      },
      {
        title: "Avanzar con un proceso adaptado a ti",
        description:
          "Acordamos objetivos que podamos revisar juntos, como retomar una actividad que has ido dejando de lado.",
      },
    ],
    modality: {
      presencial:
        "Sesiones en consulta presencial en Chamartín, en un espacio tranquilo y cuidado para trabajar la ansiedad con continuidad.",
      online:
        "Sesiones online si necesitas flexibilidad o prefieres empezar desde casa manteniendo el mismo encuadre terapéutico.",
    },
    professionalBlurb:
      "Trabajo contigo para entender qué ocurre en los momentos de mayor preocupación. Partimos de tu experiencia y revisamos cómo encajan los cambios que proponemos en tu vida diaria.",
    professionalHighlights: [
      "No se reduce la ansiedad solo al síntoma: se revisa qué está pasando en tu historia, tus vínculos y tu día a día.",
      "El proceso combina comprensión, regulación emocional y herramientas sostenibles para recuperar sensación de control.",
    ],
    faqs: [
      {
        question: "¿Tengo que preparar algo antes de ir?",
        answer: "Si te resulta útil, piensa en un momento reciente en que la preocupación cambió tus planes. En consulta podemos empezar por ahí. No hace falta enviar información personal sobre lo ocurrido.",
      },
      {
        question: "¿Cómo sé si necesito terapia por ansiedad?",
        answer:
          "Puede ser útil consultar si la ansiedad afecta a tu descanso, tus relaciones, el trabajo, tu concentración o tu bienestar diario.",
      },
      {
        question: "¿Qué se hace en la primera sesión?",
        answer:
          "La primera sesión sirve para entender qué te está pasando, revisar cómo te afecta y valorar un plan de trabajo realista.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Autoestima", href: "/tratamientos/autoestima" },
      { label: "Trauma", href: "/tratamientos/trauma" },
      { label: "Duelo", href: "/tratamientos/duelo" },
    ],
    serviceType: ["Ansiedad", "Regulación emocional", "Terapia psicológica"],
  },
  {
    slug: "terapia-pareja",
    path: "/tratamientos/terapia-pareja",
    navLabel: "Terapia de pareja",
    cardTitle: "Terapia de pareja",
    cardDescription:
      "Para trabajar comunicación, conflictos recurrentes, distancia emocional o dudas sobre la relación.",
    metaTitle: "Terapia de pareja en Chamartín, Madrid | Daniela López",
    metaDescription: "Terapia de pareja en Madrid y online para trabajar la comunicación y los conflictos. Consulta en Chamartín. Sesiones de 75 € desde la primera.",
    heroTitle: "Terapia de pareja en Chamartín, Madrid",
    heroSubtitle: "Si una conversación acaba siempre en la misma discusión, en consulta podéis dedicar tiempo a escuchar cómo la vive cada uno y decidir qué queréis trabajar.",
    heroBadges: ["Comunicación", "Conflictos", "Vínculo de pareja"],
    introTitle: "Cuándo puede ser útil la terapia de pareja",
    introBody:
      "La terapia de pareja no solo sirve cuando la relación está al límite. También puede ayudar cuando hay distancia emocional, conflictos repetidos, dificultades de comunicación o dudas sobre cómo seguir cuidando el vínculo.",
    introPoints: [
      "Discutís siempre por lo mismo y no encontráis salida.",
      "La distancia emocional o el desgaste se ha instalado.",
      "Queréis entender mejor qué está pasando en la relación.",
    ],
    symptoms: [
      "Conflictos recurrentes que no terminan de resolverse.",
      "Dificultad para hablar sin entrar en defensa o reproche.",
      "Distancia, desconexión o soledad dentro de la relación.",
      "Problemas de confianza, límites o acuerdos.",
      "Desgaste por dinámicas repetitivas.",
      "Dudas sobre continuidad o proyecto común.",
    ],
    approach: [
      {
        title: "La primera sesión de pareja",
        description:
          "En el primer encuentro escucho a los dos. Elegimos una situación que se repita y hablamos de lo que cada uno espera del proceso.",
      },
      {
        title: "Mejorar la comunicación",
        description:
          "Trabajamos para expresar necesidades, límites y emociones con más claridad y menos escalada.",
      },
      {
        title: "Tomar decisiones con más conciencia",
        description:
          "La terapia ayuda a cuidar el vínculo o revisar hacia dónde queréis ir desde una posición menos reactiva.",
      },
    ],
    modality: {
      presencial:
        "Sesiones presenciales en Chamartín para trabajar la dinámica de pareja en un entorno neutral y estructurado.",
      online:
        "Sesiones online si necesitáis mayor flexibilidad o vivís en lugares distintos, manteniendo un encuadre claro.",
    },
    professionalBlurb:
      "Mi papel es dar espacio a las dos perspectivas. Podemos observar cómo empieza un desacuerdo, qué hace cada uno a continuación y en qué momento dejáis de escucharos.",
    professionalHighlights: [
      "El foco está en comprender la dinámica que se repite, no en buscar culpables.",
      "La terapia puede ayudar tanto a cuidar la relación como a tomar decisiones más conscientes.",
    ],
    faqs: [
      {
        question: "¿Puede escribir uno de los dos para pedir cita?",
        answer: "Sí. Una persona puede consultar horarios sin compartir los datos de la otra. Acordamos cuándo podéis asistir los dos. La sesión de pareja cuesta 75 € desde la primera visita.",
      },
      {
        question: "¿Tiene sentido ir aunque no haya una crisis grave?",
        answer:
          "Sí. La terapia de pareja también puede ser útil para prevenir desgaste o entender mejor cómo estáis funcionando.",
      },
      {
        question: "¿Se puede hacer terapia de pareja online?",
        answer:
          "Sí. La modalidad online también permite trabajar la dinámica relacional con estructura y continuidad.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Autoestima", href: "/tratamientos/autoestima" },
      { label: "Ansiedad", href: "/tratamientos/ansiedad" },
      { label: "Duelo", href: "/tratamientos/duelo" },
    ],
    serviceType: ["Terapia de pareja", "Comunicación", "Vínculo"],
  },
  {
    slug: "duelo",
    path: "/tratamientos/duelo",
    navLabel: "Duelo",
    cardTitle: "Duelo",
    cardDescription:
      "Acompañamiento para transitar pérdidas, rupturas y cambios vitales con sostén emocional.",
    metaTitle: "Terapia de duelo en Chamartín, Madrid | Daniela López",
    metaDescription: "Acompañamiento psicológico tras una pérdida o un cambio vital. Sesiones con Daniela López en Chamartín, Madrid, y online. Consulta horarios y tarifas.",
    heroTitle: "Terapia para el duelo en Chamartín, Madrid",
    heroSubtitle: "Una pérdida puede cambiar desde tus rutinas hasta la manera de imaginar el futuro. En consulta podemos hablar de lo que más echas de menos y de lo que necesitas ahora.",
    heroBadges: ["Pérdidas y rupturas", "Presencial y online", "Acompañamiento respetuoso"],
    introTitle: "Cuándo puede ayudarte la terapia en un proceso de duelo",
    introBody:
      "Una pérdida, una ruptura, una enfermedad o un cambio importante pueden remover emociones difíciles de sostener. La terapia ofrece un espacio seguro para comprender lo que estás viviendo y recolocar esa experiencia a tu ritmo.",
    introPoints: [
      "Sientes que la pérdida te está desbordando.",
      "El duelo se mezcla con culpa, enfado o bloqueo.",
      "Necesitas un espacio donde poder sostenerlo con calma.",
    ],
    symptoms: [
      "Tristeza intensa o sensación de vacío.",
      "Dificultad para aceptar lo ocurrido.",
      "Culpa, rabia o confusión emocional.",
      "Cambios en sueño, apetito o energía.",
      "Aislamiento o sensación de incomprensión.",
      "Dificultad para recolocarte tras la pérdida.",
    ],
    approach: [
      {
        title: "Dar espacio a la pérdida",
        description:
          "Poner palabras a lo que ha cambiado y a cómo esa pérdida afecta tu mundo interno.",
      },
      {
        title: "Sostener emociones complejas",
        description:
          "Trabajar tristeza, rabia, culpa o bloqueo sin forzar un cierre artificial ni una respuesta correcta.",
      },
      {
        title: "Recolocar la experiencia",
        description:
          "Buscar que la pérdida pueda integrarse de una manera más habitable dentro de tu historia.",
      },
    ],
    modality: {
      presencial:
        "Sesiones en Chamartín en un espacio tranquilo para acompañar el proceso con presencia, tiempo y sostén.",
      online:
        "Sesiones online si necesitas continuidad, flexibilidad o prefieres empezar desde un entorno conocido.",
    },
    professionalBlurb:
      "Te acompaño a encontrar un lugar para la pérdida en tu día a día. Tú marcas el ritmo y decides qué recuerdos o dificultades quieres traer a consulta.",
    professionalHighlights: [
      "El proceso no busca acelerar ni cerrar de forma artificial, sino acompañar lo que necesitas elaborar.",
      "Se trabaja con las emociones que aparezcan, incluso cuando sean contradictorias o difíciles de nombrar.",
    ],
    faqs: [
      {
        question: "¿Puedo consultar por una pérdida distinta al fallecimiento de alguien?",
        answer: "Sí. Una separación, una mudanza o el final de una etapa también pueden suponer una pérdida importante. Podemos hablar de cómo te está afectando ese cambio.",
      },
      {
        question: "¿Es normal sentir emociones muy cambiantes en un duelo?",
        answer:
          "Sí. En un duelo pueden convivir tristeza, rabia, culpa, alivio o bloqueo. No hay una única forma correcta de vivirlo.",
      },
      {
        question: "¿La terapia ayuda aunque la pérdida no sea reciente?",
        answer:
          "Sí. A veces el duelo se reactiva con el tiempo o queda sin elaborar. También puede trabajarse en esos casos.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Trauma", href: "/tratamientos/trauma" },
      { label: "Ansiedad", href: "/tratamientos/ansiedad" },
      { label: "Autoestima", href: "/tratamientos/autoestima" },
    ],
    serviceType: ["Duelo", "Pérdidas", "Rupturas"],
  },
  {
    slug: "autoestima",
    path: "/tratamientos/autoestima",
    navLabel: "Autoestima",
    cardTitle: "Autoestima",
    cardDescription:
      "Para revisar autoexigencia, inseguridad, dificultad para poner límites o dependencia de la aprobación externa.",
    metaTitle: "Terapia para la autoestima en Madrid | Daniela López",
    metaDescription: "Trabaja la autocrítica, la comparación y los límites personales con Daniela López. Consulta de psicología en Chamartín, Madrid, y terapia online.",
    heroTitle: "Terapia para la autoestima en Madrid",
    heroSubtitle: "¿Te cuesta decir que no o sigues dando vueltas a un error mucho después de que haya pasado? Podemos empezar por esas situaciones cotidianas.",
    heroBadges: ["Autoconcepto", "Límites", "Presencial y online"],
    introTitle: "Qué trabajamos cuando hablamos de autoestima",
    introBody:
      "La autoestima no es solo quererse más. También tiene que ver con cómo interpretas tus errores, cuánto valor das a tus necesidades y cómo te colocas en tus relaciones. En terapia se puede revisar ese autoconcepto y construir una relación interna más segura.",
    introPoints: [
      "Predomina la autoexigencia o la sensación de no ser suficiente.",
      "Te cuesta poner límites o priorizarte.",
      "Tu seguridad depende mucho de la aprobación externa.",
    ],
    symptoms: [
      "Crítica interna muy dura o constante.",
      "Inseguridad en decisiones cotidianas.",
      "Necesidad de validación externa para sentirte bien.",
      "Dificultad para poner límites o expresar necesidades.",
      "Comparación frecuente con otras personas.",
      "Autoexigencia o culpa cuando no llegas a todo.",
    ],
    approach: [
      {
        title: "Entender de dónde viene esa mirada hacia ti",
        description:
          "Revisamos experiencias, mensajes y vínculos que han podido moldear tu autoconcepto.",
      },
      {
        title: "Trabajar la relación interna",
        description:
          "Exploramos autoexigencia, culpa, comparación y otras dinámicas que sostienen el malestar.",
      },
      {
        title: "Construir formas más seguras de estar contigo",
        description:
          "Buscamos una autoestima más realista, estable y conectada con tus necesidades y valores.",
      },
    ],
    modality: {
      presencial:
        "Sesiones en Chamartín para trabajar con calma tu historia personal, tus vínculos y la forma en la que te tratas.",
      online:
        "Modalidad online si necesitas flexibilidad o quieres empezar desde un entorno conocido sin perder profundidad terapéutica.",
    },
    professionalBlurb:
      "Me interesa entender cómo te hablas cuando algo sale mal y cuánto pesa lo que esperan los demás. Elegimos juntos por dónde empezar a cambiar esa relación contigo.",
    professionalHighlights: [
      "La terapia permite revisar de dónde vienen la autoexigencia y la inseguridad sin convertirlo en otra obligación más.",
      "El trabajo se orienta a construir una relación interna más amable, clara y sostenible.",
    ],
    faqs: [
      {
        question: "¿Puedo empezar por una dificultad concreta, como poner límites?",
        answer: "Sí. Podemos partir de una conversación en la que te costó expresar lo que querías, explorar qué te frenó y ensayar otras formas de responder.",
      },
      {
        question: "¿La autoestima se puede trabajar aunque nunca haya hecho terapia?",
        answer:
          "Sí. Es un motivo de consulta frecuente y no hace falta haber pasado por terapia antes para empezar a trabajarlo.",
      },
      {
        question: "¿Sirve si mi problema principal son mis relaciones?",
        answer:
          "Sí. Muchas veces la autoestima y la forma de vincularnos están muy conectadas, por lo que pueden abordarse juntas.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Ansiedad", href: "/tratamientos/ansiedad" },
      { label: "Terapia de pareja", href: "/tratamientos/terapia-pareja" },
      { label: "Trauma", href: "/tratamientos/trauma" },
    ],
    serviceType: ["Autoestima", "Autoconcepto", "Límites"],
  },
  {
    slug: "trauma",
    path: "/tratamientos/trauma",
    navLabel: "Trauma",
    cardTitle: "Trauma y estrés",
    cardDescription:
      "Para experiencias difíciles que siguen afectando a cómo te sientes, reaccionas o te relacionas.",
    metaTitle: "Terapia para trauma psicológico en Madrid | Daniela López",
    metaDescription: "Consulta de psicología en Chamartín, Madrid, y online. Conoce cómo planteo la primera sesión tras una experiencia difícil y cómo acordamos el ritmo de trabajo.",
    heroTitle: "Terapia para trauma psicológico en Madrid",
    heroSubtitle: "Podemos empezar hablando de cómo estás hoy. Tú decides qué quieres compartir y acordamos juntos el ritmo de las sesiones.",
    heroBadges: ["Acompañamiento gradual", "Presencial y online", "Ritmo seguro"],
    introTitle: "Qué entendemos por trauma y cuándo puede ayudarte la terapia",
    introBody:
      "El trauma no depende solo de lo que ocurrió, sino de cómo esa experiencia quedó registrada en el cuerpo, las emociones y la forma de vincularte. La terapia no busca obligarte a revivir nada, sino construir primero seguridad y recursos.",
    introPoints: [
      "Hay experiencias del pasado que siguen afectándote en el presente.",
      "Sientes bloqueos emocionales, hipervigilancia o respuestas intensas que te cuesta comprender.",
      "Algunas situaciones o relaciones activan miedo, inseguridad o desregulación emocional.",
    ],
    symptoms: [
      "Hipervigilancia o sensación constante de alerta.",
      "Bloqueo, desconexión o dificultad para sentirte presente.",
      "Reacciones intensas ante situaciones que te activan.",
      "Recuerdos intrusivos o malestar difícil de nombrar.",
      "Dificultad para confiar o sentir seguridad en vínculos.",
      "Vergüenza, culpa o amenaza interna persistente.",
    ],
    approach: [
      {
        title: "Crear seguridad antes de profundizar",
        description:
          "El trabajo empieza por generar sostén, estabilidad y recursos para que el proceso sea habitable.",
      },
      {
        title: "Entender el impacto sin forzar",
        description:
          "Se respeta tu ritmo y no se empuja a hablar de más si aún no hay base suficiente para sostenerlo.",
      },
      {
        title: "Recuperar regulación y vínculo",
        description:
          "El objetivo es ampliar tu sensación de seguridad interna y de libertad en relaciones y vida cotidiana.",
      },
    ],
    modality: {
      presencial:
        "Sesiones presenciales en Chamartín cuando necesitas un entorno cuidado y una presencia terapéutica estable.",
      online:
        "Sesiones online si necesitas flexibilidad, manteniendo una mirada gradual y adaptada a tu disponibilidad de un espacio privado.",
    },
    professionalBlurb:
      "Antes de entrar en experiencias difíciles, hablamos de qué necesitas para sentirte a salvo en consulta y de cómo avisarme si prefieres hacer una pausa.",
    professionalHighlights: [
      "El foco está en construir seguridad antes de entrar en contenidos difíciles.",
      "La intervención se adapta a lo que puedes sostener en cada momento, sin exigirte ir más rápido.",
    ],
    faqs: [
      {
        question: "¿Cómo elijo entre consulta presencial y online?",
        answer: "Podemos valorar si tienes un lugar tranquilo y privado para la videollamada o si prefieres venir al despacho de Chamartín. Puedes plantear esa duda en el primer contacto.",
      },
      {
        question: "¿Tengo que contar todo lo vivido desde la primera sesión?",
        answer:
          "No. La terapia no consiste en contarlo todo de golpe. Se trabaja a partir de lo que puedas sostener y de lo que sea posible abordar.",
      },
      {
        question: "¿Puede ayudar aunque no sepa si lo que viví fue traumático?",
        answer:
          "Sí. Si algo sigue afectando a tu forma de sentirte o vincularte, puede trabajarse aunque no tengas clara la etiqueta.",
      },
      ...commonFaqs,
    ],
    relatedTreatments: [
      { label: "Ansiedad", href: "/tratamientos/ansiedad" },
      { label: "Duelo", href: "/tratamientos/duelo" },
      { label: "Autoestima", href: "/tratamientos/autoestima" },
    ],
    serviceType: ["Trauma psicológico", "Estrés", "Regulación emocional"],
  },
]

export const treatmentRoutes = treatments.map((treatment) => treatment.path)

export function getTreatment(slug: string) {
  return treatments.find((treatment) => treatment.slug === slug)
}
