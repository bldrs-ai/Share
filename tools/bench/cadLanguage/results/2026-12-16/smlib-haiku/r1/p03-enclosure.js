let shellBox = Box(80, 50, 30)
shellBox = shellBox.fillet(shellBox.edges().parallelTo(Z), 4)
const part = shellBox.shell(2, shellBox.faces().top())
