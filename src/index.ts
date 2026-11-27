export async function openStudio() {
	await eda.sys_IFrame.openIFrame('/dist/iframe/index.html', 900, 600, 'caseform-studio', {
		title: '壳作 · PCB 外壳设计',
		maximizeButton: true,
		minimizeButton: true,
	});
}
