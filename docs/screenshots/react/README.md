# Comparación visual de la migración a React

Capturas de página completa de la demo sin conexión en Chromium, con idioma es-CL, movimiento reducido y reloj inicial del 16/12/2026 a las 12:00. La referencia corresponde a `0e4d525`. El tamaño indicado corresponde a la ventana del navegador.

| Ventana | Perfil | Tema | Antes | Con React |
| --- | --- | --- | --- | --- |
| 1366×900 | Secretaria | Claro | ![Antes](before/1366-light-secretaria.png) | ![Con React](after/1366-light-secretaria.png) |
| 1366×900 | Secretaria | Oscuro | ![Antes](before/1366-dark-secretaria.png) | ![Con React](after/1366-dark-secretaria.png) |
| 1366×900 | Jefa | Claro | ![Antes](before/1366-light-jefa.png) | ![Con React](after/1366-light-jefa.png) |
| 1366×900 | Jefa | Oscuro | ![Antes](before/1366-dark-jefa.png) | ![Con React](after/1366-dark-jefa.png) |
| 375×812 | Secretaria | Claro | ![Antes](before/375-light-secretaria.png) | ![Con React](after/375-light-secretaria.png) |
| 375×812 | Secretaria | Oscuro | ![Antes](before/375-dark-secretaria.png) | ![Con React](after/375-dark-secretaria.png) |
| 375×812 | Jefa | Claro | ![Antes](before/375-light-jefa.png) | ![Con React](after/375-light-jefa.png) |
| 375×812 | Jefa | Oscuro | ![Antes](before/375-dark-jefa.png) | ![Con React](after/375-dark-jefa.png) |

En móvil las cuatro comparaciones coinciden píxel por píxel. En escritorio se observaron pequeñas diferencias de renderizado, con un máximo de 187 píxeles distintos en una captura de 1366 × 900.
